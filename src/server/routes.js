// src/server/routes.js — REST API 路由
const fs = require('fs');
const path = require('path');
const { resolvePath } = require('../config');
const { HttpError, ok } = require('./router');
const { normalizePeriod, inferMarket, isBoardIndex } = require('../core/quote-format');
const { toBeijingClock, marketPhase } = require('../core/trading-hours');

const bool = v => v === true || v === '1' || v === 'true' || v === 'yes';
const intOr = (v, d) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : d; };
const numOr = (v, d) => { if (v === '' || v == null) return d; const n = Number(v); return Number.isFinite(n) ? n : d; };

function parseCodesParam(q) {
  if (!q) return null;
  return String(q).split(',').map(s => s.trim()).filter(Boolean);
}

function registerRoutes(router, { ctx, services }) {
  const { watchService, settingsService, alertService, authService, scheduler, poller } = services;
  let levelsTimer = null;
  function scheduleLevelsRefresh() {
    if (!scheduler) return;
    if (process.env.THS_WORKBENCH_NO_SCHEDULER === '1') return;
    if (levelsTimer) clearTimeout(levelsTimer);
    levelsTimer = setTimeout(() => {
      levelsTimer = null;
      scheduler.runNow('levels_refresh', 'event').catch(() => {});
      scheduler.runNow('quant_technical', 'event').catch(() => {});
    }, 350);
  }
  const searchService = require('../services/search-service');
  const quoteService = require('../services/quote-service');
  const klineService = require('../services/kline-service');
  const analysisService = require('../services/analysis-service');
  const marketService = require('../services/market-service');
  const portfolioService = require('../services/portfolio-service');
  const watchlistService = require('../services/watchlist-service');
  const scannerService = require('../services/scanner-service');
  const backtestService = require('../services/backtest-service');
  const dailyService = require('../services/daily-service');
  const reportService = require('../services/report-service');
  const quantService = require('../services/quant-service');

  // ── system ──
  router.get('/api/health', async () => ({ ok: true, uptime: process.uptime(), version: '0.1.0' }));
  let bridgeCache = { at: 0, value: null };
  async function bridgeStatus() {
    if (Date.now() - bridgeCache.at < 5000 && bridgeCache.value) return bridgeCache.value;
    let value;
    try {
      const r = await Promise.race([
        ctx.bridge.health(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 800)),
      ]);
      value = { online: !!(r && r.ok), connections: r ? r.connections : 0, error: null };
    } catch (e) {
      value = { online: false, connections: 0, error: e.message };
    }
    bridgeCache = { at: Date.now(), value };
    return value;
  }
  router.get('/api/status', async () => {
    const clock = marketPhase();
    const bridge = await bridgeStatus();
    const env = (ctx.config && ctx.config.dataSource && ctx.config.dataSource.strategy) || 'auto';
    return {
      server: { host: ctx.config.server.host, port: ctx.config.server.port, uptime: process.uptime(), version: '0.1.0' },
      clock: { now: Date.now(), date: clock.clock.dateStr, time: `${String(clock.clock.hour).padStart(2, '0')}:${String(clock.clock.min).padStart(2, '0')}:${String(clock.clock.sec).padStart(2, '0')}`, phase: clock.phase, inSession: clock.inSession, label: clock.label },
      bridge,
      dataSource: { strategy: env, lastSource: watchService.state.lastSource, lastError: watchService.state.lastError },
      watch: watchService.getStatus(),
      poller: poller ? poller.getStatus() : null,
      authRequired: authService.required,
      db: (() => { try { return ctx.store.stats(); } catch (e) { return null; } })(),
      jobs: scheduler ? scheduler.getJobs().map(j => ({ name: j.name, enabled: j.enabled, running: j.running, lastRun: j.lastRun ? { status: j.lastRun.status, finishedAt: j.lastRun.finishedAt, error: j.lastRun.error } : null, nextRunInMs: j.nextRunInMs })) : [],
    };
  });

  // ── auth ──
  router.get('/api/auth/me', async () => ({ required: authService.required, authenticated: true }));
  router.post('/api/auth/login', async ({ body }) => {
    if (!authService.required) return { token: '', required: false };
    const t = body && body.token;
    if (!authService.checkLogin(t)) throw new HttpError(401, '访问 Token 不正确', 'UNAUTHORIZED');
    return { token: String(t), required: true };
  });

  // ── settings ──
  router.get('/api/settings', async () => settingsService.getEffective());
  router.patch('/api/settings', async ({ body }) => settingsService.update(body || {}));
  router.post('/api/settings/reset', async ({ body, query }) => settingsService.reset((body && body.section) || query.section || null));

  // ── watchlist ──
  router.get('/api/watchlist/groups', async () => watchlistService.groups(ctx));
  router.get('/api/watchlist', async () => watchlistService.list(ctx));
  router.post('/api/watchlist', async ({ body }) => {
    const item = await watchlistService.add(ctx, body || {});
    if (watchService) watchService.state.items = [];
    scheduleLevelsRefresh();
    return item;
  });
  router.post('/api/watchlist/clear', async () => { watchlistService.clear(ctx); watchService.state.items = []; return { cleared: true }; });
  router.patch('/api/watchlist/:code', async ({ params, body }) => {
    const item = watchlistService.update(ctx, params.code, body || {});
    watchService.state.items = [];
    return item;
  });
  router.delete('/api/watchlist/:code', async ({ params }) => { watchlistService.remove(ctx, params.code); watchService.state.items = []; scheduleLevelsRefresh(); return { removed: true }; });

  // ── search ──
  router.get('/api/search', async ({ query }) => {
    if (!query.q) throw new HttpError(400, '缺少 q 参数');
    return searchService.search(ctx, query.q);
  });

  // ── quotes / kline / trend ──
  router.get('/api/quotes/latest', async ({ query }) => {
    const codes = parseCodesParam(query.codes);
    return quoteService.getLatestQuotes(ctx, codes);
  });
  router.get('/api/quotes', async ({ query }) => {
    const codes = parseCodesParam(query.codes);
    if (bool(query.refresh)) {
      let items;
      if (codes && codes.length) items = codes.map(c => ({ code: c, market: inferMarket(c) || '' }));
      else items = watchService.resolvePool().map(it => ({ code: it.code, market: it.market || inferMarket(it.code) || '' }));
      if (!items.length) return [];
      return quoteService.fetchQuotes(ctx, items, { source: query.source });
    }
    return quoteService.getLatestQuotes(ctx, codes || undefined);
  });
  router.get('/api/quote/:code', async ({ params, query }) => {
    return quoteService.fetchQuote(ctx, params.code, { market: query.market, source: query.source, allowStale: true });
  });
  router.get('/api/trend/:code', async ({ params, query }) => {
    return quoteService.fetchTrend(ctx, params.code, {
      market: query.market, count: numOr(query.count, 0), refresh: bool(query.refresh), source: query.source,
    });
  });
  router.get('/api/kline/:code', async ({ params, query }) => {
    const period = normalizePeriod(query.period || 'day');
    const adjust = ['forward', 'backward', 'none'].includes(query.adjust) ? query.adjust : 'forward';
    const bars = await klineService.loadKline(ctx, {
      code: params.code, market: query.market, period, count: Math.max(1, intOr(query.count, 250)), adjust, source: query.source,
    }, { refresh: bool(query.refresh), excludeForming: false });
    return {
      code: params.code, period, adjust, count: bars.length,
      source: bars.source || null, asOf: bars.asOf || null, cachedAt: bars.cachedAt || null,
      stale: !!bars.stale, truncated: !!bars.truncated, bars,
    };
  });

  // ── analysis / quant ──
  router.get('/api/analyze/:code', async ({ params, query }) => {
    return analysisService.analyzeCode(ctx, params.code, {
      period: query.period, count: intOr(query.count, 250), adjust: query.adjust,
      refresh: bool(query.refresh), source: query.source,
      withQuote: !bool(query.noQuote),
      excludeForming: bool(query.excludeForming),
    });
  });
  router.get('/api/compare', async ({ query }) => {
    let codes = parseCodesParam(query.codes);
    if (!codes || !codes.length) {
      if (query.pool === 'watchlist' || !query.codes) codes = watchlistService.list(ctx).map(w => w.code);
    }
    if (!codes || !codes.length) throw new HttpError(400, '缺少 codes 参数或自选池为空');
    return analysisService.compareCodes(ctx, codes, { period: query.period, count: intOr(query.count, 250), refresh: bool(query.refresh) });
  });
  router.get('/api/quant/:code', async ({ params, query }) => {
    const code = String(params.code);
    if (bool(query.compute)) {
      try { await quantService.computeTechnicalForCode(ctx, code, { force: bool(query.force), refresh: bool(query.refresh) }); } catch (e) { /* ignore */ }
    }
    return {
      code,
      name: ctx.store.watchlist.getName(code) || code,
      technical: ctx.store.quant.getLatestQuant('technical_summary', code, 'day'),
      multiTf: ctx.store.quant.getLatestQuant('multi_tf', code, 'day'),
      levels: ctx.store.quant.getLatestQuant('levels', code, 'day'),
      intraday: ctx.store.quant.getLatestQuant('intraday_features', code, 'intraday'),
      liveFeatures: watchService.getFeatures(code),
      history: ctx.store.quant.getQuantHistory('technical_summary', code, 30),
    };
  });

  // ── market ──
  router.get('/api/market', async ({ query }) => marketService.getMarket(ctx, { refresh: bool(query.refresh) }));
  router.get('/api/index', async ({ query }) => marketService.getIndex(ctx, query.code || null, { refresh: bool(query.refresh), includeBars: bool(query.includeBars) }));
  router.get('/api/sectors', async ({ query }) => marketService.getSectors(ctx, { type: query.type || 'industry', top: intOr(query.top, 20), sort: query.sort || 'pct', refresh: bool(query.refresh) }));
  router.get('/api/fundflow', async ({ query }) => marketService.getFundflow(ctx, { top: intOr(query.top, 10), codes: parseCodesParam(query.codes), refresh: bool(query.refresh) }));
  router.get('/api/rank', async ({ query }) => marketService.getRank(ctx, { kind: query.kind || 'zdfph', top: intOr(query.top, 20) }));
  router.get('/api/lhb', async ({ query }) => marketService.getLhb(ctx, { top: intOr(query.top, 15) }));
  router.get('/api/turnover', async ({ query }) => marketService.getTurnover(ctx, { period: query.period || 'minute' }));
  router.get('/api/fundamental/:code', async ({ params }) => marketService.getFundamental(ctx, params.code));
  router.get('/api/environment', async ({ query }) => marketService.getEnvironment(ctx, { refresh: bool(query.refresh), allowStale: true }));

  // ── alerts ──
  router.get('/api/alerts/summary', async ({ query }) => alertService.summary(query.date));
  router.get('/api/alerts/dates', async () => ctx.store.alerts.listDates(120));
  router.post('/api/alerts/ack-all', async ({ body }) => ({ count: alertService.ackAll(body && body.date) }));
  router.get('/api/alerts', async ({ query }) => {
    const opts = {
      date: query.date || undefined,
      startDate: query.startDate || undefined,
      endDate: query.endDate || undefined,
      code: query.code || undefined,
      category: query.category || undefined,
      level: query.level || undefined,
      acked: query.acked != null && query.acked !== '' ? bool(query.acked) : undefined,
      limit: Math.min(2000, Math.max(1, intOr(query.limit, 200))),
      offset: Math.max(0, intOr(query.offset, 0)),
    };
    return {
      items: alertService.list(opts),
      summary: alertService.summary(query.date),
    };
  });
  router.post('/api/alerts/:id/ack', async ({ params }) => {
    const rec = alertService.ack(params.id);
    if (!rec) throw new HttpError(404, '未找到告警');
    return rec;
  });
  router.post('/api/alerts/:id/snooze', async ({ params, body }) => {
    const minutes = Math.max(1, numOr(body && body.minutes, 30));
    const rec = alertService.snooze(params.id, Date.now() + minutes * 60000);
    if (!rec) throw new HttpError(404, '未找到告警');
    return rec;
  });

  // ── watch control ──
  router.get('/api/watch/snapshot', async () => watchService.getSnapshot());
  router.get('/api/watch/status', async () => ({ watch: watchService.getStatus(), poller: poller ? poller.getStatus() : null }));
  router.post('/api/watch/pause', async () => { if (poller) poller.pause(); return { paused: true }; });
  router.post('/api/watch/resume', async () => { if (poller) poller.resume(); return { paused: false }; });
  router.post('/api/watch/refresh', async () => {
    const r = poller ? poller.refreshNow() : { skipped: true };
    return r;
  });
  router.post('/api/watch/reload', async () => {
    watchService.state.items = [];
    watchService.state.levels = {};
    watchService.state.trendCache = {};
    await watchService.refreshPool();
    await watchService.buildLevels(watchService.state.items);
    return { pool: watchService.state.items.length, levels: Object.keys(watchService.state.levels).length };
  });

  // ── portfolio / positions ──
  router.get('/api/positions', async ({ query }) => portfolioService.listPositions(ctx, { capital: numOr(query.capital, null) }));
  router.post('/api/positions', async ({ body }) => {
    const r = await portfolioService.addPosition(ctx, body || {});
    watchService.state.items = [];
    scheduleLevelsRefresh();
    return r;
  });
  router.post('/api/positions/sell', async ({ body }) => {
    const r = await portfolioService.sellPosition(ctx, body || {});
    watchService.state.items = [];
    scheduleLevelsRefresh();
    return r;
  });
  router.post('/api/positions/trades', async ({ body }) => {
    const b = body || {};
    const r = b.action === 'sell' ? await portfolioService.sellPosition(ctx, b) : await portfolioService.addPosition(ctx, b);
    watchService.state.items = [];
    return r;
  });
  router.get('/api/positions/:code/risk', async ({ params, query }) => portfolioService.getPositionRisk(ctx, params.code, {
    capital: numOr(query.capital, null), stop: query.stop, target: query.target, refresh: bool(query.refresh),
  }));
  router.patch('/api/positions/:code/stop', async ({ params, body }) => { const r = portfolioService.updateStop(ctx, params.code, body && body.stop, { source: body && body.source }); scheduleLevelsRefresh(); return r; });
  router.delete('/api/positions/:code', async ({ params }) => { portfolioService.removePosition(ctx, params.code); watchService.state.items = []; scheduleLevelsRefresh(); return { removed: true }; });
  router.post('/api/positions/clear', async () => { portfolioService.clearPositions(ctx); watchService.state.items = []; return { cleared: true }; });
  router.get('/api/trades', async ({ query }) => portfolioService.listTrades(ctx, {
    code: query.code, startDate: query.startDate, endDate: query.endDate, limit: query.limit ? intOr(query.limit, 500) : undefined,
  }));
  router.get('/api/portfolio/risk', async ({ query }) => portfolioService.getPortfolioRisk(ctx, {
    codes: parseCodesParam(query.codes), count: intOr(query.count, 120), refresh: bool(query.refresh),
  }));
  router.get('/api/risk', async ({ query }) => portfolioService.getPortfolioRisk(ctx, {
    codes: parseCodesParam(query.codes), count: intOr(query.count, 120), refresh: bool(query.refresh),
  }));
  router.post('/api/position/calc', async ({ body }) => {
    const b = body || {};
    if (!b.code) throw new HttpError(400, '缺少股票代码');
    const capital = b.capital != null ? numOr(b.capital, null) : (portfolioService.resolveCapital(ctx) || null);
    return analysisService.calcPositionFor(ctx, b.code, {
      risk: numOr(b.risk, null), stop: numOr(b.stop, null), target: numOr(b.target, null),
      atrMult: numOr(b.atrMult, null), price: numOr(b.price, null), capital,
      period: b.period, count: intOr(b.count, 250), refresh: bool(b.refresh),
    });
  });

  // ── scanner / backtest ──
  router.post('/api/scan', async ({ body }) => scannerService.run(ctx, body || {}));
  router.get('/api/scans/saved', async () => ctx.store.quant.listSavedScans());
  router.post('/api/scans/saved', async ({ body }) => ctx.store.quant.saveScan(body || {}));
  router.delete('/api/scans/saved/:id', async ({ params }) => ({ removed: ctx.store.quant.removeSavedScan(params.id) }));
  router.post('/api/backtest', async ({ body }) => backtestService.run(ctx, body || {}));
  router.get('/api/backtests', async ({ query }) => ctx.store.quant.listBacktests({ code: query.code, limit: intOr(query.limit, 30) }));

  // ── daily / review ──
  router.get('/api/daily/dates', async ({ query }) => ctx.store.quant.listDailyDates(query.origin || 'live', intOr(query.limit, 120)));
  router.get('/api/daily/snapshots', async ({ query }) => {
    if (query.date) return ctx.store.quant.listDailySnapshotsByDate(query.date, query.origin || 'live');
    if (query.code) return ctx.store.quant.listDailySnapshotsByCode(query.code, query.origin || 'live', intOr(query.limit, 100));
    const dates = ctx.store.quant.listDailyDates(query.origin || 'live', intOr(query.limit, 30));
    const latest = dates[0];
    return latest ? ctx.store.quant.listDailySnapshotsByDate(latest, query.origin || 'live') : [];
  });
  router.get('/api/daily/review', async ({ query }) => dailyService.dailyReview(ctx, {
    sinceDays: intOr(query.since, 90), minN: intOr(query.minN, 5), code: query.code || null,
  }));
  router.get('/api/daily/lessons', async ({ query }) => {
    let list = ctx.store.quant.listLessons();
    if (query.category) list = list.filter(l => l.category === query.category);
    return list;
  });
  router.post('/api/daily/lessons', async ({ body }) => {
    const b = body || {};
    if (!b.text || !String(b.text).trim()) throw new HttpError(400, '经验内容不能为空');
    return ctx.store.quant.addLesson({ category: b.category || '经验', code: b.code || null, text: String(b.text).trim(), meta: b.meta || {} });
  });
  router.patch('/api/daily/lessons/:id', async ({ params, body }) => {
    const r = ctx.store.quant.updateLesson(params.id, body || {});
    if (!r) throw new HttpError(404, '经验不存在');
    return r;
  });
  router.delete('/api/daily/lessons/:id', async ({ params }) => ({ removed: ctx.store.quant.removeLesson(params.id) }));
  router.post('/api/daily/replay', async ({ body }) => dailyService.dailyReplay(ctx, body || {}));
  router.post('/api/daily/run', async ({ body }) => dailyService.dailyRun(ctx, nextRunOpts(body || {}, ctx)));
  router.get('/api/daily/suggestions', async ({ query }) => ctx.store.quant.listPoolSuggestions(query.date));
  router.post('/api/daily/suggestions/:id/apply', async ({ params, body }) => dailyService.applySuggestion(ctx, params.id, { yes: bool(body && body.yes) }));

  // ── reports ──
  router.post('/api/reports/export', async ({ body }) => {
    const b = body || {};
    const r = await reportService.exportReport(ctx, { type: b.type || 'daily', format: b.format || 'md', params: b.params || {}, save: b.save !== false });
    if (b.returnContent) {
      return r;
    }
    return {
      filename: r.filename, mime: r.mime, outPath: r.outPath,
      size: Buffer.byteLength(r.content, 'utf8'),
      content: r.content,
    };
  });
  router.get('/api/reports/files', async () => {
    const dir = resolvePath(ctx.config, (ctx.config.storage && ctx.config.storage.exportsDir) || 'data/exports');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter(f => /\.(md|html|json)$/.test(f)).map(f => {
      const st = fs.statSync(path.join(dir, f));
      return { name: f, size: st.size, mtime: st.mtimeMs };
    }).sort((a, b) => b.mtime - a.mtime);
  });
  router.get('/api/reports/download', async ({ query, res }) => {
    if (!query.file || query.file.includes('..') || query.file.includes('/')) throw new HttpError(400, '非法文件名');
    const dir = resolvePath(ctx.config, (ctx.config.storage && ctx.config.storage.exportsDir) || 'data/exports');
    const file = path.join(dir, query.file);
    if (!fs.existsSync(file)) throw new HttpError(404, '报告不存在');
    const ext = path.extname(query.file).toLowerCase();
    const mime = ext === '.html' ? 'text/html; charset=utf-8' : ext === '.json' ? 'application/json; charset=utf-8' : 'text/markdown; charset=utf-8';
    res.writeHead(200, { 'Content-Type': mime, 'Content-Disposition': `attachment; filename="${encodeURIComponent(query.file)}"` });
    res.end(fs.readFileSync(file));
    return undefined;
  });

  // ── data ──
  router.get('/api/data/verify', async () => ctx.store.verify());
  router.post('/api/data/backup', async ({ body }) => {
    const dir = path.resolve(resolvePath(ctx.config, (ctx.config.storage && ctx.config.storage.backupsDir) || 'data/backups'));
    const clk = toBeijingClock();
    const stamp = `${clk.dateStr}-${String(clk.hour).padStart(2, '0')}${String(clk.min).padStart(2, '0')}${String(clk.sec).padStart(2, '0')}`;
    let name = `manual-${stamp}.db`;
    if (body && body.dest) {
      const raw = String(body.dest);
      if (raw.includes('/') || raw.includes('\\') || raw.includes('..') || !raw.endsWith('.db')) {
        throw new HttpError(400, '备份文件名只能为 backups 目录下的 .db 文件名');
      }
      name = path.basename(raw);
    }
    const dest = path.join(dir, name);
    if (!path.resolve(dest).startsWith(dir + path.sep)) throw new HttpError(400, '备份路径不合法');
    ctx.store.backup(dest);
    return { dest, exists: fs.existsSync(dest) };
  });
  router.post('/api/data/import-legacy', async ({ body }) => {
    const baseDir = path.resolve(resolvePath(ctx.config, 'data'));
    let dataDir = baseDir;
    if (body && body.dataDir) {
      const candidate = path.resolve(String(body.dataDir));
      if (candidate !== baseDir && !candidate.startsWith(baseDir + path.sep)) {
        throw new HttpError(400, '只允许导入工作台 data/ 目录下的旧数据');
      }
      dataDir = candidate;
    }
    return ctx.store.importLegacyData({ dataDir, force: !!(body && body.force) });
  });

  // ── jobs ──
  router.get('/api/jobs', async () => scheduler ? scheduler.getJobs() : []);
  router.get('/api/jobs/runs', async ({ query }) => ctx.store.jobs.listRuns({
    job: query.job || undefined, limit: Math.min(500, Math.max(1, intOr(query.limit, 50))), offset: Math.max(0, intOr(query.offset, 0)),
  }));
  router.post('/api/jobs/:name/run', async ({ params, body }) => {
    if (!scheduler) throw new HttpError(400, '调度器未启用');
    const extra = {};
    if (body && body.bodyParams && params.name === 'daily_close') extra.dailyOpts = body.bodyParams;
    return scheduler.runNow(params.name, 'manual', extra);
  });
  router.patch('/api/jobs/:name', async ({ params, body }) => {
    if (!scheduler) throw new HttpError(400, '调度器未启用');
    const enabled = scheduler.setEnabled(params.name, body && body.enabled != null ? body.enabled : true);
    return { name: params.name, enabled };
  });
}

function nextRunOpts(b, ctx) {
  return {
    codes: b.codes || undefined, pool: b.pool, count: b.count, refresh: !!b.refresh,
    sinceDays: b.sinceDays || b.since, minN: b.minN, candidates: b.candidates,
    delayMs: b.delayMs, force: !!b.force, auto: !!b.auto, source: b.source,
    now: b.now || undefined,
  };
}

module.exports = { registerRoutes };
