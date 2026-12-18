// src/services/quant-service.js — 后台量化计算任务实现
const { analyzeBars } = require('../core/indicators');
const { detectPatterns, recentPatterns } = require('../core/patterns');
const { detectSR } = require('../core/support-resistance');
const { scoreBars } = require('../core/score');
const { buildSummary } = require('../core/summary');
const { inferMarket, isBoardIndex } = require('../core/quote-format');
const { loadKline, ttlMsForPeriod, barsHash } = require('./kline-service');
const { resolveName } = require('./search-service');
const { fetchTrend, fetchQuotes } = require('./quote-service');
const { getMarket, getIndex, getSectors, getFundflow, getEnvironment } = require('./market-service');
const { getPortfolioRisk, trackStopViolations, listPositions } = require('./portfolio-service');
const { activeDate } = require('./watch-service');

async function computeTechnicalForCode(ctx, code, opts = {}) {
  const c = String(code);
  if (isBoardIndex(c)) return { code: c, skipped: true, reason: 'board' };
  const market = opts.market || inferMarket(c) || '';
  if (!market) throw new Error('无法推断市场码');
  const weights = (ctx.config.score && ctx.config.score.weights) || null;

  const bars = await loadKline(ctx, { code: c, market, period: 'day', count: 250, adjust: 'forward', source: opts.source }, {
    maxAgeMs: opts.maxAgeMs != null ? opts.maxAgeMs : ttlMsForPeriod(ctx.config, 'day'),
    refresh: !!opts.refresh,
    excludeForming: false,
  });
  if (bars.length < 30) return { code: c, skipped: true, reason: `数据不足(${bars.length})` };

  let weekBars = null;
  try {
    weekBars = await loadKline(ctx, { code: c, market, period: 'week', count: 120, adjust: 'forward', source: opts.source }, {
      maxAgeMs: ttlMsForPeriod(ctx.config, 'week'), refresh: !!opts.refresh, excludeForming: false,
    });
  } catch (e) { weekBars = null; }

  const hash = barsHash(bars) + '|' + (weekBars ? barsHash(weekBars) : 'na');
  const prev = ctx.store.quant.getLatestQuant('technical_summary', c, 'day');
  if (!opts.force && prev && prev.barsHash === hash) {
    return { code: c, skipped: true, reason: 'unchanged', payload: prev.payload };
  }

  const a = analyzeBars(bars);
  const patterns = detectPatterns(bars);
  const score = scoreBars(bars, { analysis: a, patterns, weights });
  const sr = detectSR(bars);
  const summary = buildSummary(c, bars, { analysis: a, patterns, score, sr });
  const name = opts.name || ctx.store.watchlist.getName(c) || (ctx.store.watchlist.get(c) || {}).name || (await resolveName(ctx, c)) || c;
  let weekSummary = null;
  if (weekBars && weekBars.length >= 30) {
    try {
      const wa = analyzeBars(weekBars);
      const wp = detectPatterns(weekBars);
      const ws = scoreBars(weekBars, { analysis: wa, patterns: wp, weights });
      const wsr = detectSR(weekBars);
      weekSummary = buildSummary(c, weekBars, { analysis: wa, patterns: wp, score: ws, sr: wsr });
    } catch (e) { weekSummary = null; }
  }
  let resonance = '无数据';
  if (weekSummary) {
    const d = summary.score, w = weekSummary.score;
    if (d >= 60 && w >= 60) resonance = '日周共振看多';
    else if (d <= 40 && w <= 40) resonance = '日周共振看空';
    else if (d >= 60 && w < 50) resonance = '日强周弱（逆势）';
    else if (d <= 40 && w >= 60) resonance = '日弱周强（回调）';
    else resonance = '中性';
  }
  const payload = {
    ...summary,
    code: c,
    name,
    market,
    isBoard: false,
    closes30: bars.slice(-30).map(b => Number(b.close)).filter(v => Number.isFinite(v)),
    multiTf: {
      day: summary,
      week: weekSummary ? { score: weekSummary.score, signal: weekSummary.signal, signalGrade: weekSummary.signalGrade, signalLabel: weekSummary.signalLabel, maAlignment: weekSummary.maAlignment, macdStatus: weekSummary.macdStatus, close: weekSummary.close, date: weekSummary.date } : null,
      resonance,
    },
    source: bars.source || null,
    asOf: bars.asOf || null,
    stale: !!bars.stale,
    period: 'day',
    updatedAt: new Date().toISOString(),
  };
  const tradeDate = (summary.date || activeDate()).slice(0, 10);
  ctx.store.quant.saveQuantResult({
    code: c, kind: 'technical_summary', period: 'day', tradeDate, payload, barsHash: hash,
  });
  try {
    ctx.store.quant.saveQuantResult({
      code: c, kind: 'multi_tf', period: 'day', tradeDate,
      payload: { code: c, name, resonance, day: payload.multiTf.day, week: payload.multiTf.week },
    });
  } catch (e) { /* ignore */ }
  if (ctx.eventBus) ctx.eventBus.emit('quant', { code: c, kind: 'technical_summary', payload });
  return { code: c, skipped: false, payload };
}

async function refreshTechnical(ctx, watchService, opts = {}) {
  if (!watchService.state.items.length) await watchService.refreshPool();
  const items = watchService.state.items;
  const out = { total: items.length, computed: 0, skipped: 0, errors: [] };
  for (const it of items) {
    if (isBoardIndex(it.code)) { out.skipped++; continue; }
    try {
      const r = await computeTechnicalForCode(ctx, it.code, {
        name: it.name, market: it.market, source: opts.source, refresh: !!opts.refresh, force: !!opts.force,
        maxAgeMs: opts.maxAgeMs,
      });
      if (r.skipped) out.skipped++;
      else {
        out.computed++;
        watchService.state.summaries[it.code] = r.payload;
      }
    } catch (e) {
      out.errors.push({ code: it.code, error: e.message });
    }
  }
  return out;
}

function saveIntradayFeatures(ctx, watchService) {
  const feats = watchService.state.latestFeatures || {};
  const date = watchService.state.date || activeDate();
  let saved = 0;
  for (const [code, f] of Object.entries(feats)) {
    try {
      ctx.store.quant.saveQuantResult({
        code, kind: 'intraday_features', period: 'intraday', tradeDate: date, payload: f,
      });
      saved++;
    } catch (e) { /* ignore */ }
  }
  return { saved, date };
}

async function refreshRisk(ctx, watchService) {
  const meta = { positions: 0, risk: null, violations: 0, errors: [] };
  // 更新破位违规计数（用最新行情快照）
  try {
    const positions = ctx.store.portfolio.positionsList().filter(p => p.qty > 0);
    const quotes = ctx.store.quotes.listLatest(positions.map(p => p.code));
    const qMap = Object.fromEntries(quotes.map(q => [q.code, q]));
    const dataDate = (watchService && watchService.state.date) || activeDate();
    const v = trackStopViolations(ctx, qMap, dataDate);
    meta.positions = positions.length;
    meta.violations = v.filter(x => x.broken).length;
    try {
      ctx.store.quant.saveQuantResult({
        code: null, kind: 'position_violations', period: null, tradeDate: dataDate,
        payload: { date: dataDate, items: v, computedAt: new Date().toISOString() },
      });
    } catch (e) { /* ignore */ }
  } catch (e) { meta.errors.push(`violations: ${e.message}`); }

  try {
    const risk = await getPortfolioRisk(ctx, {});
    meta.risk = { codes: risk.codes.length, effectiveBets: risk.metrics && risk.metrics.effectiveBets };
    ctx.store.quant.saveQuantResult({
      code: null, kind: 'portfolio_risk', period: null, tradeDate: activeDate(),
      payload: { ...risk, computedAt: new Date().toISOString() },
    });
    if (ctx.eventBus) ctx.eventBus.emit('quant', { code: null, kind: 'portfolio_risk', payload: risk });
  } catch (e) { meta.errors.push(`risk: ${e.message}`); }

  try {
    const pos = await listPositions(ctx, {});
    ctx.store.quant.saveQuantResult({
      code: null, kind: 'positions_overview', period: null, tradeDate: activeDate(),
      payload: { ...pos, computedAt: new Date().toISOString() },
    });
  } catch (e) { meta.errors.push(`positions: ${e.message}`); }

  return meta;
}

async function refreshMarket(ctx) {
  const out = { market: false, index: false, environment: null, errors: [] };
  try { await getMarket(ctx, { refresh: true }); out.market = true; } catch (e) { out.errors.push(`market: ${e.message}`); }
  try { await getIndex(ctx, null, { refresh: true }); out.index = true; } catch (e) { out.errors.push(`index: ${e.message}`); }
  try {
    const env = await getEnvironment(ctx, { refresh: true, allowStale: true });
    out.environment = env.factor || null;
  } catch (e) { out.errors.push(`env: ${e.message}`); }
  try {
    const m = ctx.store.quant.getMarketSnapshot('market');
    if (m && ctx.eventBus) ctx.eventBus.emit('market', { kind: 'market', payload: m.payload });
    const idx = ctx.store.quant.getMarketSnapshot('index');
    if (idx && ctx.eventBus) ctx.eventBus.emit('market', { kind: 'index', payload: idx.payload });
    const env = ctx.store.quant.getMarketSnapshot('environment');
    if (env && ctx.eventBus) ctx.eventBus.emit('market', { kind: 'environment', payload: env.payload });
  } catch (e) { /* ignore */ }
  return out;
}

async function refreshSectors(ctx) {
  const out = { industry: 0, concept: 0, fundflow: 0, errors: [] };
  try {
    const r = await getSectors(ctx, { type: 'industry', top: 50, sort: 'pct' });
    out.industry = r.rows.length;
    if (ctx.eventBus) ctx.eventBus.emit('market', { kind: 'sectors', payload: r });
  } catch (e) { out.errors.push(`industry: ${e.message}`); }
  try {
    const r = await getSectors(ctx, { type: 'concept', top: 30 });
    out.concept = r.rows.length;
    if (ctx.eventBus) ctx.eventBus.emit('market', { kind: 'sectors', payload: r });
  } catch (e) { out.errors.push(`concept: ${e.message}`); }
  try {
    const r = await getFundflow(ctx, { top: 30, refresh: true });
    out.fundflow = r.rows.length;
    if (ctx.eventBus) ctx.eventBus.emit('market', { kind: 'fundflow', payload: r });
  } catch (e) { out.errors.push(`fundflow: ${e.message}`); }
  return out;
}

async function refreshTrend(ctx, watchService, opts = {}) {
  if (!watchService.state.items.length) await watchService.refreshPool();
  const items = watchService.state.items.filter(it => !isBoardIndex(it.code));
  const out = { total: items.length, fetched: 0, errors: [] };
  const limit = opts.maxItems || 80;
  let idx = 0;
  const workers = Array.from({ length: Math.min(3, items.length) }, async () => {
    for (;;) {
      const i = idx++;
      if (i >= items.length || i >= limit) return;
      const it = items[i];
      try {
        await fetchTrend(ctx, it.code, { market: it.market, refresh: true, source: opts.source });
        out.fetched++;
      } catch (e) {
        out.errors.push({ code: it.code, error: e.message });
      }
    }
  });
  await Promise.all(workers);
  // 清空 watch-service 分时缓存，让下一 tick 读取新数据
  try { watchService.state.trendCache = {}; } catch (e) { /* ignore */ }
  return out;
}

module.exports = {
  computeTechnicalForCode, refreshTechnical, saveIntradayFeatures,
  refreshRisk, refreshMarket, refreshSectors, refreshTrend,
};
