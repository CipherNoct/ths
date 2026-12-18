// src/services/scanner-service.js — 选股扫描（11 条件 + 方向门控 + 估值增强）
const { CRITERIA, runScan } = require('../core/scanner');
const { inferMarket, isBoardIndex } = require('../core/quote-format');
const { loadKline, ttlMsForPeriod, barsHash } = require('./kline-service');
const { resolveName, search } = require('./search-service');
const { fetchQuotes } = require('./quote-service');
const { getMarket } = require('./market-service');
const { detectPatterns, recentPatterns } = require('../core/patterns');
const { analyzeBars } = require('../core/indicators');
const { scoreBars } = require('../core/score');
const { detectSR } = require('../core/support-resistance');
const { buildSummary } = require('../core/summary');

function marketEnvOf(marketRes) {
  if (!marketRes || !marketRes.market) return null;
  const m = marketRes.market;
  if (m.totalUp == null || m.totalDown == null) return null;
  return { up: m.totalUp, down: m.totalDown, mood: m.mood };
}

function resolvePool(ctx, opts = {}) {
  if (opts.codes) {
    const arr = Array.isArray(opts.codes) ? opts.codes : String(opts.codes).split(',');
    return arr.map(s => String(s).trim()).filter(Boolean).map(code => {
      const w = ctx.store.watchlist.get(code);
      return { code, name: (w && w.name) || ctx.store.watchlist.getName(code) || code, market: (w && w.market) || inferMarket(code) || '' };
    });
  }
  const seen = new Set();
  const out = [];
  for (const w of ctx.store.watchlist.list()) {
    if (!w.enabled || seen.has(w.code)) continue;
    seen.add(w.code);
    out.push({ code: w.code, name: w.name || ctx.store.watchlist.getName(w.code) || w.code, market: w.market || inferMarket(w.code) || '' });
  }
  for (const p of ctx.store.portfolio.positionsList()) {
    if (!(Number(p.qty) > 0) || seen.has(p.code)) continue;
    seen.add(p.code);
    out.push({ code: p.code, name: p.name || ctx.store.watchlist.getName(p.code) || p.code, market: p.market || inferMarket(p.code) || '', held: true });
  }
  return out;
}

async function run(ctx, opts = {}) {
  const criterionNames = Array.isArray(opts.criteria) && opts.criteria.length
    ? opts.criteria
    : (typeof opts.criteria === 'string' && opts.criteria ? opts.criteria.split(',').map(s => s.trim()).filter(Boolean) : ['macd-golden']);
  for (const name of criterionNames) {
    if (!CRITERIA[name]) throw new Error(`未知选股条件 "${name}"，可选: ${Object.keys(CRITERIA).join('/')}`);
  }

  let items;
  if (opts.universe) {
    const rows = await search(ctx, opts.universe);
    items = rows
      .filter(r => /^[603]/.test(String(r.code)) && /A/.test(r.market || ''))
      .map(r => ({ code: String(r.code), name: r.name || String(r.code), market: inferMarket(r.code) || '' }));
    if (!items.length) throw new Error(`未搜到 "${opts.universe}" 相关 A 股`);
  } else {
    items = resolvePool(ctx, opts);
  }
  if (!items.length) throw new Error('池为空：请先添加自选股或用 codes 指定');

  const cliPeriod = String(opts.period || 'day');
  const delayMs = Math.max(0, Number(opts.delayMs != null ? opts.delayMs : (ctx.config.dataSource && ctx.config.dataSource.scanDelayMs) || 0));
  const scanOpts = {
    period: cliPeriod,
    count: Math.max(30, Number(opts.count) || 250),
    adjust: opts.adjust || 'forward',
    delayMs,
    refresh: !!opts.refresh,
    minScore: opts.minScore != null ? Number(opts.minScore) : null,
    lookback: Math.max(1, Number(opts.lookback) || 5),
    oversold: opts.oversold != null ? Number(opts.oversold) : null,
    overbought: opts.overbought != null ? Number(opts.overbought) : null,
    breakN: Math.max(5, Number(opts.breakN) || 20),
    volumeRatio: opts.volumeRatio != null ? Number(opts.volumeRatio) : null,
    atrMin: opts.atrMin != null ? Number(opts.atrMin) : null,
    atrMax: opts.atrMax != null ? Number(opts.atrMax) : null,
    scoreThreshold: opts.scoreThreshold != null ? Number(opts.scoreThreshold) : null,
    maxAgeMs: ttlMsForPeriod(ctx.config, cliPeriod),
    weights: (ctx.config.score && ctx.config.score.weights) || null,
    loadKline: (ctxArg, cacheArg, params, o) => loadKline(ctx, { ...params, source: opts.source }, o),
  };

  let marketEnv = null;
  if (opts.onlyHot) {
    try {
      const m = await getMarket(ctx, { refresh: false });
      marketEnv = marketEnvOf(m);
      scanOpts.marketCold = !!(marketEnv && marketEnv.mood.includes('普跌'));
    } catch (e) { scanOpts.marketCold = false; }
  }

  const results = await runScan(ctx, null, items, criterionNames, scanOpts);
  const passed = results.filter(r => r.passed);
  const skipped = results.filter(r => r.skipped);

  // 名称补全 + 估值增强（失败不阻塞）
  for (const r of passed) {
    if (!r.name || r.name === r.code) {
      const nm = await resolveName(ctx, r.code);
      if (nm) r.name = nm;
    }
  }
  let valuations = {};
  if (passed.length) {
    try {
      const qItems = passed.map(r => ({ code: r.code, market: inferMarket(r.code) || '' })).filter(it => it.market);
      const rows = await fetchQuotes(ctx, qItems, { source: opts.source, allowStale: true });
      for (const q of rows) valuations[q.code] = q;
    } catch (e) { /* ignore */ }
  }

  const out = passed.map(r => {
    const a = r.analysis;
    const v = valuations[r.code] || ctx.store.quotes.getLatest(r.code);
    return {
      code: r.code,
      name: r.name,
      market: inferMarket(r.code) || '',
      close: a && a.latest ? a.latest.close : null,
      score: r.score ? r.score.total : null,
      signal: r.score ? r.score.signal : null,
      maAlignment: a ? a.ma.alignment : null,
      macdStatus: a ? a.macd.status : null,
      criteria: (r.matched || []).map(m => ({ name: m.name, label: m.label, detail: m.detail || null })),
      criteriaText: (r.matched || []).map(m => m.label + (m.detail ? `(${m.detail})` : '')).join(' | '),
      patterns: recentPatterns(r.patterns || [], 3).map(p => ({ label: p.label, direction: p.direction })),
      support: null,
      resistance: null,
      valuation: v ? {
        price: v.price, pct: v.pct, turnoverRate: v.turnoverRate, volumeRatio: v.volumeRatio,
        pe: v.pe, pb: v.pb, totalMv: v.totalMv, source: v.source || null, asOf: v.asOf || null,
      } : null,
      sparkValues: r.sparkValues || null,
      error: null,
    };
  });

  // 补支撑压力（用命中股的 bars 快速算，避免额外网络）
  const passedByCode = new Map(passed.map(r => [r.code, r]));
  for (const o of out) {
    const r = passedByCode.get(o.code);
    if (r && r.bars) {
      try {
        const sr = detectSR(r.bars);
        o.support = sr.support[0] ? sr.support[0].price : null;
        o.resistance = sr.resistance[0] ? sr.resistance[0].price : null;
      } catch (e) { /* ignore */ }
    }
  }

  return {
    criteria: criterionNames.map(n => ({ name: n, label: CRITERIA[n].label })),
    poolCount: items.length,
    passedCount: out.length,
    skippedCount: skipped.length,
    results: out,
    skipped: skipped.map(r => ({ code: r.code, name: r.name, error: r.error || null })),
    marketEnv,
    gate: opts.onlyHot ? { enabled: true, marketCold: !!scanOpts.marketCold } : { enabled: false },
    asOf: new Date().toISOString(),
  };
}

module.exports = { run, resolvePool, marketEnvOf, CRITERIA };
