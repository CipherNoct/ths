// src/services/analysis-service.js — 技术分析 / 评分 / 信号 / 多周期 / 对比 / 仓位计算
const {
  analyzeBars, atr, adx, cci, obv, wr, sar, roc, vwap, mfi,
} = require('../core/indicators');
const { detectPatterns, recentPatterns } = require('../core/patterns');
const { detectSR } = require('../core/support-resistance');
const { scoreBars } = require('../core/score');
const { classifySignal } = require('../core/signal');
const { buildSummary } = require('../core/summary');
const { calcPosition, calcStopTarget } = require('../core/position');
const { normalizePeriod, inferMarket, isBoardIndex, priceDigits } = require('../core/quote-format');
const { loadKline, ttlMsForPeriod, barsHash } = require('./kline-service');
const { resolveName } = require('./search-service');
const { fetchQuote } = require('./quote-service');

const round = (v, d = 2) => (v == null || !Number.isFinite(Number(v)) ? null : Number(Number(v).toFixed(d)));

function buildSignalInput(a, score, sr, patterns, bars) {
  const closes = bars.map(b => b.close);
  const highs = bars.map(b => b.high);
  const lows = bars.map(b => b.low);
  const adxR = adx(highs, lows, closes, 14);
  const last = bars.length - 1;
  return {
    maAlignment: a.ma.alignment,
    macdStatus: a.macd.status,
    adx: adxR.adx[last],
    patterns: recentPatterns(patterns, 3),
    kdj: { k: a.kdj.k, d: a.kdj.d },
    rsi6: a.rsi.rsi6,
    support: sr.support[0] ? sr.support[0].price : null,
    resistance: sr.resistance[0] ? sr.resistance[0].price : null,
    close: closes[last],
  };
}

/** 完整技术分析（与 ths analyze --json 同口径 + 摘要 + 信号分级） */
async function analyzeCode(ctx, code, opts = {}) {
  const c = String(code).trim();
  const cliPeriod = normalizePeriod(opts.period || 'day');
  const count = Math.max(30, Number(opts.count) || 250);
  const adjust = opts.adjust || 'forward';
  const market = opts.market != null && String(opts.market) !== '' ? String(opts.market) : (inferMarket(c) || '');
  if (!market) throw new Error(`无法推断市场码 ${c}`);

  const bars = await loadKline(ctx, { code: c, market, period: cliPeriod, count, adjust, source: opts.source }, {
    maxAgeMs: ttlMsForPeriod(ctx.config, cliPeriod),
    refresh: !!opts.refresh,
    excludeForming: !!opts.excludeForming,
  });
  if (bars.length < 30) throw new Error(`数据太少（${bars.length} 根），建议加大 count（如 250）`);

  const weights = (ctx.config.score && ctx.config.score.weights) || opts.weights || null;
  const a = analyzeBars(bars);
  const patternsAll = detectPatterns(bars);
  const patterns = recentPatterns(patternsAll, 5);
  const score = scoreBars(bars, { analysis: a, patterns: patternsAll, weights });
  const sr = detectSR(bars);
  const closes = bars.map(b => b.close);
  const highs = bars.map(b => b.high);
  const lows = bars.map(b => b.low);
  const vols = bars.map(b => b.volume);
  const last = bars.length - 1;
  const pd = priceDigits(c);
  const roundP = v => round(v, pd);
  // 3 位小数品种（ETF/基金/债券）：修正 analyzeBars 默认 2 位取整的展示值，避免 0.802 变成 0.81
  if (pd === 3) {
    for (const k of ['ma5', 'ma10', 'ma20', 'ma60']) {
      if (a.ma && a.ma.series && a.ma.series[k]) a.ma[k] = roundP(a.ma.series[k][last]);
    }
    if (a.boll && a.boll.series) {
      for (const k of ['up', 'mid', 'low']) if (a.boll.series[k]) a.boll[k] = roundP(a.boll.series[k][last]);
    }
    if (a.macd && a.macd.series) {
      a.macd.dif = round(a.macd.series.dif[last], 4);
      a.macd.dea = round(a.macd.series.dea[last], 4);
      a.macd.hist = round(a.macd.series.hist[last], 4);
    }
    a.latest = { ...a.latest, close: roundP(closes[last]) };
  }

  const atrS = atr(highs, lows, closes, 14);
  const adxR = adx(highs, lows, closes, 14);
  const cciS = cci(highs, lows, closes, 20);
  const wrS = wr(closes, highs, lows, 14);
  const obvS = obv(closes, vols);
  const sarS = sar(highs, lows);
  const rocS = roc(closes, 12);
  const vwapS = vwap(highs, lows, closes, vols);
  const mfiS = mfi(highs, lows, closes, vols, 14);

  const atrV = atrS[last];
  const atrPct = atrV && closes[last] ? (atrV / closes[last]) * 100 : null;
  const sigInfo = classifySignal(score, buildSignalInput(a, score, sr, patternsAll, bars));
  const summary = buildSummary(c, bars, { analysis: a, patterns: patternsAll, score, sr });
  const name = (await resolveName(ctx, c)) || c;

  let valuation = null;
  if (opts.withQuote !== false) {
    try {
      const q = await fetchQuote(ctx, c, { market, source: opts.source });
      if (q) {
        valuation = {
          price: q.price, pct: q.pct, change: q.change, prevClose: q.prevClose,
          open: q.open, high: q.high, low: q.low,
          turnoverRate: q.turnoverRate, volumeRatio: q.volumeRatio,
          pe: q.pe, pb: q.pb, totalMv: q.totalMv, floatMv: q.floatMv,
          limitUp: q.limitUp, limitDown: q.limitDown,
          source: q.source, asOf: q.asOf, stale: !!q.stale,
        };
      }
    } catch (e) { /* 估值获取失败不影响分析 */ }
  }

  const enriched = {
    ...a,
    name,
    isBoard: isBoardIndex(c),
    valuation,
    atr: { value: roundP(atrV), pct: round(atrPct), series: atrS },
    adx: {
      pdi: round(adxR.pdi[last]), mdi: round(adxR.mdi[last]), adx: round(adxR.adx[last]),
      trend: adxR.pdi[last] != null && adxR.mdi[last] != null ? (adxR.pdi[last] > adxR.mdi[last] ? '多头' : '空头') : '-',
      series: adxR,
    },
    cci: { value: round(cciS[last]), series: cciS },
    wr: { value: round(wrS[last]), series: wrS },
    obv: { trend: obvS[last] >= obvS[Math.max(0, last - 5)] ? '上升' : '下降', series: obvS },
    sar: { value: roundP(sarS[last]), trend: sarS[last] != null ? (closes[last] >= sarS[last] ? '看多（价在 SAR 上方）' : '看空（价在 SAR 下方）') : '-', series: sarS },
    roc: { value: round(rocS[last]), series: rocS },
    vwap: { value: roundP(vwapS[last]), series: vwapS },
    mfi: { value: round(mfiS[last]), series: mfiS },
    patterns: { recent: patterns.map(p => ({ label: p.label, direction: p.direction, index: p.index, date: p.date })), count: patternsAll.reduce((s, x) => s + x.length, 0) },
    supportResistance: sr,
    score,
    signal: { ...sigInfo, base: score.signal },
    summary,
  };

  return {
    code: c,
    name,
    market,
    period: cliPeriod,
    adjust,
    count: bars.length,
    source: bars.source || null,
    asOf: bars.asOf || null,
    cachedAt: bars.cachedAt || null,
    stale: !!bars.stale,
    truncated: !!bars.truncated,
    forming: !!opts.formingHint,
    bars,
    analysis: enriched,
    summary,
    barsHash: barsHash(bars),
  };
}

/** 精简摘要（供复盘/监控/扫描复用，不重复拉 K 线时可传 bars） */
function summarizeBars(code, bars, opts = {}) {
  const weights = opts.weights || null;
  const a = opts.analysis || analyzeBars(bars);
  const patterns = opts.patterns || detectPatterns(bars);
  const score = opts.score || scoreBars(bars, { analysis: a, patterns, weights });
  const sr = opts.sr || detectSR(bars);
  const base = buildSummary(code, bars, { analysis: a, patterns, score, sr });
  const sigInfo = classifySignal(score, buildSignalInput(a, score, sr, patterns, bars));
  return {
    ...base,
    signalGrade: sigInfo.grade,
    signalLabel: sigInfo.label,
    conflicts: sigInfo.conflicts,
  };
}

/** 多周期过滤（日线 + 周线） */
async function multiTimeframe(ctx, code, opts = {}) {
  const c = String(code).trim();
  const market = opts.market != null ? String(opts.market) : (inferMarket(c) || '');
  const res = {};
  for (const p of ['day', 'week']) {
    try {
      const bars = await loadKline(ctx, { code: c, market, period: p, count: p === 'day' ? 250 : 120, adjust: 'forward', source: opts.source }, {
        maxAgeMs: ttlMsForPeriod(ctx.config, p), refresh: !!opts.refresh, excludeForming: p === 'day',
      });
      if (bars.length >= 30) res[p] = summarizeBars(c, bars, { weights: (ctx.config.score && ctx.config.score.weights) || null });
      else res[p] = null;
    } catch (e) { res[p] = null; }
  }
  const day = res.day, week = res.week;
  let resonance = '无数据';
  if (day && week) {
    const dScore = day.score, wScore = week.score;
    if (dScore >= 60 && wScore >= 60) resonance = '日周共振看多';
    else if (dScore <= 40 && wScore <= 40) resonance = '日周共振看空';
    else if (dScore >= 60 && wScore < 50) resonance = '日强周弱（逆势）';
    else if (dScore <= 40 && wScore >= 60) resonance = '日弱周强（回调）';
    else resonance = '中性';
  }
  return { code: c, day, week, resonance };
}

/** 跨股横向对比 */
async function compareCodes(ctx, codes, opts = {}) {
  const out = [];
  for (const code of codes) {
    const c = String(code).trim();
    if (!c) continue;
    try {
      const cliPeriod = normalizePeriod(opts.period || 'day');
      const market = opts.market != null && opts.market !== '' ? String(opts.market) : (inferMarket(c) || '');
      const bars = await loadKline(ctx, { code: c, market, period: cliPeriod, count: Math.max(60, Number(opts.count) || 250), adjust: 'forward' }, {
        maxAgeMs: ttlMsForPeriod(ctx.config, cliPeriod), refresh: !!opts.refresh, excludeForming: cliPeriod === 'day',
      });
      const s = summarizeBars(c, bars, { weights: (ctx.config.score && ctx.config.score.weights) || null });
      const name = (await resolveName(ctx, c)) || c;
      let quote = ctx.store.quotes.getLatest(c);
      out.push({ ...s, code: c, name, quote: quote ? { price: quote.price, pct: quote.pct } : null, error: null });
    } catch (e) {
      out.push({ code: c, name: c, error: e.message });
    }
  }
  return out;
}

/** 仓位计算 */
async function calcPositionFor(ctx, code, opts = {}) {
  const c = String(code).trim();
  const market = opts.market != null && opts.market !== '' ? String(opts.market) : (inferMarket(c) || '');
  const cliPeriod = normalizePeriod(opts.period || 'day');
  const bars = await loadKline(ctx, { code: c, market, period: cliPeriod, count: Math.max(60, Number(opts.count) || 250), adjust: 'forward' }, {
    maxAgeMs: ttlMsForPeriod(ctx.config, cliPeriod), refresh: !!opts.refresh, excludeForming: cliPeriod === 'day',
  });
  const risk = opts.risk != null ? Number(opts.risk) : (ctx.config.account && ctx.config.account.riskPerTrade);
  const r = calcPosition(bars, {
    risk, atrMult: opts.atrMult, stop: opts.stop, target: opts.target, price: opts.price, capital: opts.capital,
  });
  // 环境系数修正（弱环境建议仓位 ×0.5，仅提示不自动改数）
  let env = null;
  try {
    const { getEnvironment } = require('./market-service');
    env = await getEnvironment(ctx, { allowStale: true });
  } catch (e) { /* ignore */ }
  let adjusted = null;
  if (env && env.factor && env.factor.factor && env.factor.factor < 1) {
    const factor = env.factor.factor;
    adjusted = {
      factor,
      level: env.factor.level,
      reason: env.factor.reason,
      shares: r.feasible ? Math.floor(r.shares * factor / 100) * 100 : null,
      note: `环境弱（${env.factor.level}），仓位按系数 ${factor} 收缩：${r.shares} → ${Math.floor(r.shares * factor / 100) * 100} 股`,
    };
  }
  const name = (await resolveName(ctx, c)) || c;
  return { code: c, name, period: cliPeriod, ...r, envAdjusted: adjusted };
}

module.exports = {
  analyzeCode, summarizeBars, multiTimeframe, compareCodes, calcPositionFor,
  calcStopTarget, buildSignalInput,
};
