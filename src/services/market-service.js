// src/services/market-service.js — 大盘情绪 / 指数趋势 / 板块 / 资金流 / 排行 / 龙虎榜 / F10 / 成交额 / 环境系数
const { httpGet, fetchHtml } = require('../datasource/net');
const {
  parseRealheadJsonp, snapshotFromItems,
  parseIndustrySectors, parseConceptSectors, parseFundflow, parseZdfph, parseTechRank, parseLhb, parseFundamental,
} = require('../datasource/parsers');
const {
  INDEXES, DEFAULT_INDEX_CODES, fetchIndexDailyBars, fetchIndexSnapshot, summarizeIndexTrend, fetchAllIndexBars,
} = require('../core/index-kline');
const { formatTurnover, escapeExpression, inferMarket } = require('../core/quote-format');
const { envPositionFactor } = require('../core/iron-rules');
const { toBeijingClock, latestExpectedTradingDate } = require('../core/trading-hours');

const INDEX_CODES = ['hs_1A0001', 'hs_399001', 'hs_399006'];
const SECTORS_URLS = {
  industry: 'https://q.10jqka.com.cn/thshy/',
  concept: 'https://q.10jqka.com.cn/gn/',
};
const RANK_KINDS = {
  zdfph: { label: '涨跌幅排行', url: 'https://data.10jqka.com.cn/market/zdfph/', parse: parseZdfph },
  cxg: { label: '创新高', url: 'https://data.10jqka.com.cn/rank/cxg/', parse: parseTechRank },
  cxd: { label: '创新低', url: 'https://data.10jqka.com.cn/rank/cxd/', parse: parseTechRank },
  lxsz: { label: '连续上涨', url: 'https://data.10jqka.com.cn/rank/lxsz/', parse: parseTechRank },
  lxxd: { label: '连续下跌', url: 'https://data.10jqka.com.cn/rank/lxxd/', parse: parseTechRank },
  cxfl: { label: '持续放量', url: 'https://data.10jqka.com.cn/rank/cxfl/', parse: parseTechRank },
  cxsl: { label: '持续缩量', url: 'https://data.10jqka.com.cn/rank/cxsl/', parse: parseTechRank },
  xstp: { label: '向上突破', url: 'https://data.10jqka.com.cn/rank/xstp/', parse: parseTechRank },
  xxtp: { label: '向下突破', url: 'https://data.10jqka.com.cn/rank/xxtp/', parse: parseTechRank },
  ljqs: { label: '量价齐升', url: 'https://data.10jqka.com.cn/rank/ljqs/', parse: parseTechRank },
  ljqd: { label: '量价齐跌', url: 'https://data.10jqka.com.cn/rank/ljqd/', parse: parseTechRank },
};

function pctOf(price, prevClose) {
  if (price == null || prevClose == null || Number(prevClose) === 0) return null;
  return ((Number(price) / Number(prevClose)) - 1) * 100;
}

function moodLabel(up, down) {
  if (up == null || down == null || Number(down) === 0) return '-';
  const ratio = Number(up) / Number(down);
  if (ratio >= 2) return '普涨强势';
  if (ratio >= 1.2) return '涨多跌少';
  if (ratio > 0.8) return '分化震荡';
  if (ratio > 0.4) return '跌多涨少';
  return '普跌弱势';
}

function todayOrLastTradingDate() {
  const c = toBeijingClock();
  if (c.wd === 0 || c.wd === 6) return latestExpectedTradingDate();
  if (c.minutes < 9 * 60 + 15) return latestExpectedTradingDate();
  return c.dateStr;
}

async function fetchOneIndex(code) {
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const buf = await httpGet(`https://d.10jqka.com.cn/v2/realhead/${code}/last.js`, { timeoutMs: 12000 });
      return snapshotFromItems(code, parseRealheadJsonp(buf.toString('utf8')));
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

async function fetchMarketDirect() {
  const results = await Promise.allSettled(INDEX_CODES.map(fetchOneIndex));
  const snaps = results.filter(r => r.status === 'fulfilled').map(r => r.value).filter(s => s.name);
  if (!snaps.length) throw new Error('realhead 三个指数均获取失败');
  return snaps;
}

async function loadMarketRaw(ctx) {
  try {
    return await fetchMarketDirect();
  } catch (directErr) {
    try {
      return await ctx.loggedCall('market', {}, 'window.__ths.market()');
    } catch (bridgeErr) {
      throw new Error(`大盘数据获取失败：Node 直连 ${directErr.message}；Bridge ${bridgeErr.message}`);
    }
  }
}

function normalizeMarketData(raw) {
  if (!Array.isArray(raw) || !raw.length) return null;
  const rows = raw.map(d => ({
    code: d.code,
    name: d.name,
    price: d.price != null ? Number(d.price) : null,
    prevClose: d.prevClose != null ? Number(d.prevClose) : null,
    open: d.open != null ? Number(d.open) : null,
    high: d.high != null ? Number(d.high) : null,
    low: d.low != null ? Number(d.low) : null,
    change: d.change != null ? Number(d.change) : null,
    pct: pctOf(d.price, d.prevClose),
    amount: d.amount != null ? Number(d.amount) : null,
    up: d.upCount != null ? Number(d.upCount) : null,
    down: d.downCount != null ? Number(d.downCount) : null,
    flat: d.flatCount != null ? Number(d.flatCount) : null,
    updateTime: d.updateTime || null,
  }));
  const sh = rows.find(r => r.code === '1A0001');
  const sz = rows.find(r => r.code === '399001');
  const cyb = rows.find(r => r.code === '399006');
  const totalUp = sh && sz && sh.up != null && sz.up != null ? sh.up + sz.up : null;
  const totalDown = sh && sz && sh.down != null && sz.down != null ? sh.down + sz.down : null;
  const totalAmount = sh && sz && sh.amount != null && sz.amount != null
    ? sh.amount + sz.amount
    : rows.filter(r => r.code !== '399006').reduce((s, r) => s + (r.amount || 0), 0);
  return {
    indices: rows,
    market: { totalUp, totalDown, totalAmount, mood: moodLabel(totalUp, totalDown), updateTime: rows[0].updateTime || null },
    source: 'direct',
    asOf: rows[0].updateTime || null,
  };
}

async function getMarket(ctx, opts = {}) {
  if (!opts.refresh) {
    const latest = ctx.store.quant.getMarketSnapshot('market');
    if (latest && latest.payload && Date.now() - latest.ts < (opts.maxAgeMs != null ? opts.maxAgeMs : 15000)) {
      return { ...latest.payload, cached: true, fetchedAt: new Date(latest.ts).toISOString() };
    }
  }
  const raw = await loadMarketRaw(ctx);
  const norm = normalizeMarketData(raw);
  if (!norm) throw new Error('未返回大盘数据');
  try { ctx.store.quant.saveMarketSnapshot('market', norm, { tradeDate: todayOrLastTradingDate() }); } catch (e) { /* ignore */ }
  return norm;
}

function normLive(live) {
  if (!live) return null;
  const n = v => (v == null || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null));
  return {
    price: n(live.price), prevClose: n(live.prevClose), open: n(live.open), high: n(live.high), low: n(live.low),
    pct: n(live.pct), change: n(live.change), amount: n(live.amount),
    up: n(live.upCount), down: n(live.downCount), flat: n(live.flatCount),
    updateTime: live.updateTime || null,
  };
}

async function getIndex(ctx, codeArg, opts = {}) {
  const codes = codeArg ? [String(codeArg).toUpperCase()] : DEFAULT_INDEX_CODES;
  for (const c of codes) {
    if (!INDEXES[c]) throw new Error(`未知指数码 "${c}"，可用: ${Object.keys(INDEXES).join('/')}`);
  }
  if (!opts.refresh && !opts.includeBars) {
    const cached = ctx.store.quant.getMarketSnapshot('index');
    if (cached && cached.payload && cached.payload.items && Date.now() - cached.ts < (opts.maxAgeMs != null ? opts.maxAgeMs : 60000)) {
      const items = cached.payload.items.filter(it => codes.includes(it.code));
      if (items.length === codes.length) return { items, cached: true, fetchedAt: new Date(cached.ts).toISOString() };
    }
  }
  const items = await Promise.all(codes.map(async (c) => {
    const meta = INDEXES[c];
    const [barsRes, liveRes] = await Promise.allSettled([fetchIndexDailyBars(c), fetchIndexSnapshot(c)]);
    const bars = barsRes.status === 'fulfilled' ? barsRes.value : null;
    const live = liveRes.status === 'fulfilled' ? normLive(liveRes.value) : null;
    const trend = bars ? summarizeIndexTrend(bars) : null;
    const error = !bars
      ? ((barsRes.reason && barsRes.reason.message) || '日K拉取失败')
      : (!trend ? '日K不足 20 根，无法判断趋势' : null);
    return {
      code: c, name: meta.name, bars: bars ? bars.length : 0,
      trend, live, error,
      barsData: opts.includeBars && bars ? bars : undefined,
    };
  }));
  try {
    if (!opts.includeBars) {
      ctx.store.quant.saveMarketSnapshot('index', { items }, { tradeDate: todayOrLastTradingDate() });
    }
  } catch (e) { /* ignore */ }
  return { items };
}

async function getSectors(ctx, opts = {}) {
  const type = opts.type || 'industry';
  if (!SECTORS_URLS[type]) throw new Error(`未知板块类型 "${type}"，可选: industry|concept`);
  const top = Math.max(1, Math.min(100, Number(opts.top) || 20));
  const html = await fetchHtml(SECTORS_URLS[type], { timeoutMs: 20000 });
  let rows = type === 'industry' ? parseIndustrySectors(html) : parseConceptSectors(html);
  if (type === 'industry') {
    const sort = ['pct', 'netIn', 'amount', 'up'].includes(opts.sort) ? opts.sort : 'pct';
    rows = rows.filter(r => r[sort] != null).sort((a, b) => b[sort] - a[sort]);
  }
  rows = rows.slice(0, top);
  const out = { type, rows, asOf: new Date().toISOString(), tradeDate: todayOrLastTradingDate() };
  try {
    ctx.store.quant.saveMarketSnapshot(`sectors_${type}`, out, { tradeDate: out.tradeDate });
  } catch (e) { /* ignore */ }
  return out;
}

function parseCnMoney(s) {
  if (s == null) return null;
  const t = String(s).trim().replace(/-->/g, '').trim();
  if (!t || t === '--' || t === '-') return null;
  const m = t.match(/^(-?\d+(?:\.\d+)?)(亿|万)?$/);
  if (!m) return null;
  const num = parseFloat(m[1]);
  if (m[2] === '亿') return num * 1e8;
  if (m[2] === '万') return num * 1e4;
  return num;
}

async function fetchFundflowDirect() {
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const html = await fetchHtml('https://data.10jqka.com.cn/funds/ggzjl/code/600519/', { timeoutMs: 20000 });
      const parsed = parseFundflow(html);
      if (parsed.rows.length) return parsed;
      lastErr = new Error('资金流页面未解析出行数据');
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

async function loadFundflow(ctx) {
  try {
    return await fetchFundflowDirect();
  } catch (directErr) {
    try {
      return await ctx.loggedCall('fundflow', {}, `window.__ths.fundflow('600519')`);
    } catch (bridgeErr) {
      throw new Error(`资金流数据获取失败：Node 直连 ${directErr.message}；Bridge ${bridgeErr.message}`);
    }
  }
}

function normalizeFundflow(data) {
  const rows = (data.rows || []).map((r, i) => ({
    rank: r.rank || String(i + 1),
    code: String(r.code || '').trim(),
    name: String(r.name || '').trim(),
    price: r.price != null ? parseFloat(r.price) : null,
    pct: r.pct != null ? parseFloat(String(r.pct).replace('%', '')) : null,
    turnoverRate: r.turnoverRate != null ? parseFloat(String(r.turnoverRate).replace('%', '')) : null,
    net: parseCnMoney(r.net),
    inflow: parseCnMoney(r.inflow),
    outflow: parseCnMoney(r.outflow),
    amount: parseCnMoney(r.amount),
    bigIn: parseCnMoney(r.bigIn),
  })).filter(r => r.code && r.name);
  rows.sort((a, b) => {
    if (a.net == null && b.net == null) return 0;
    if (a.net == null) return 1;
    if (b.net == null) return -1;
    return b.net - a.net;
  });
  return rows;
}

async function getFundflow(ctx, opts = {}) {
  const top = Math.max(1, Math.min(100, Number(opts.top) || 10));
  let data;
  if (!opts.refresh) {
    const cached = ctx.store.quant.getMarketSnapshot('fundflow');
    if (cached && cached.payload && Date.now() - cached.ts < (opts.maxAgeMs != null ? opts.maxAgeMs : 60000)) {
      data = { rows: cached.payload.rows || [], headers: cached.payload.headers || null };
    }
  }
  if (!data) data = await loadFundflow(ctx);
  const all = normalizeFundflow(data);
  const codesFilter = Array.isArray(opts.codes) ? opts.codes.map(String) : [];
  const rows = codesFilter.length ? all.filter(r => codesFilter.includes(r.code)) : all.slice(0, top);
  const out = { headers: data.headers || null, rows, allCount: all.length, asOf: new Date().toISOString(), tradeDate: todayOrLastTradingDate() };
  if (!codesFilter.length) {
    try { ctx.store.quant.saveMarketSnapshot('fundflow', { rows: all.slice(0, 50), headers: data.headers || null }, { tradeDate: out.tradeDate }); } catch (e) { /* ignore */ }
  }
  return out;
}

async function getRank(ctx, opts = {}) {
  const kind = opts.kind || 'zdfph';
  const meta = RANK_KINDS[kind];
  if (!meta) throw new Error(`未知排行类型 "${kind}"，可选: ${Object.keys(RANK_KINDS).join('|')}`);
  const top = Math.max(1, Math.min(100, Number(opts.top) || 20));
  const html = await fetchHtml(meta.url, { timeoutMs: 20000 });
  const rows = meta.parse(html).slice(0, top);
  return { kind, label: meta.label, rows, asOf: new Date().toISOString(), tradeDate: todayOrLastTradingDate() };
}

async function getLhb(ctx, opts = {}) {
  const top = Math.max(1, Math.min(100, Number(opts.top) || 15));
  const html = await fetchHtml('https://data.10jqka.com.cn/market/longhu/', { timeoutMs: 25000 });
  let rows = parseLhb(html).filter(r => r.net != null && r.name && r.name !== r.code);
  rows.sort((a, b) => (b.net || 0) - (a.net || 0));
  return { rows: rows.slice(0, top), total: rows.length, asOf: new Date().toISOString(), tradeDate: todayOrLastTradingDate() };
}

function cleanName(name) {
  return String(name).replace(/^(本期|中报|年报|一季报|中报扣非后|本期扣非后)/, '').trim() || name;
}

async function getFundamental(ctx, code) {
  const c = String(code || '').trim();
  if (!/^\d{6}$/.test(c)) throw new Error(`代码格式不正确: ${c}`);
  if (inferMarket(c) == null) throw new Error(`无法推断市场码（${c}），F10 仅支持 A 股个股`);
  const html = await fetchHtml(`https://basic.10jqka.com.cn/${c}/finance.html`, { timeoutMs: 20000 });
  const r = parseFundamental(html);
  return {
    code: c,
    ...r,
    items: (r.items || []).map(it => ({ ...it, name: cleanName(it.name) })),
    asOf: new Date().toISOString(),
  };
}

function fillAverage(parsed, period = 'day') {
  if (!parsed || !Array.isArray(parsed.points)) return parsed;
  const cur = parsed.header && parsed.header.average_turnover;
  if (cur && Number(cur.value) > 0) return parsed;
  if (period !== 'day') {
    if (parsed.header) delete parsed.header.average_turnover;
    return parsed;
  }
  const last60 = parsed.points.slice(-60).filter(p => Number.isFinite(Number(p.value)));
  if (!last60.length) return parsed;
  const avg = Math.round(last60.reduce((s, p) => s + Number(p.value), 0) / last60.length);
  parsed.header = parsed.header || {};
  parsed.header.average_turnover = { name: '近60日平均成交额', value: avg };
  return parsed;
}

async function getTurnover(ctx, opts = {}) {
  const period = opts.period || 'minute';
  if (!['minute', 'day'].includes(period)) throw new Error('未知 period，可选: minute|day');
  const charts = await ctx.loggedCall('turnover', { period }, `window.__ths.turnover('${escapeExpression(period)}')`);
  const parsed = fillAverage(formatTurnover(charts), period);
  if (!parsed) throw new Error('未返回成交额数据');
  return { ...parsed, period, asOf: new Date().toISOString() };
}

/** 环境系数：大盘情绪 + 指数 MA20 → envPositionFactor */
async function getEnvironment(ctx, opts = {}) {
  if (!opts.refresh) {
    const cached = ctx.store.quant.getMarketSnapshot('environment');
    if (cached && cached.payload && Date.now() - cached.ts < (opts.maxAgeMs != null ? opts.maxAgeMs : 60000)) {
      return { ...cached.payload, cached: true };
    }
  }
  const out = { mood: null, indices: {}, factor: null, market: null, error: null };
  try {
    const m = await getMarket(ctx, { refresh: false, maxAgeMs: opts.maxAgeMs });
    out.market = m.market;
    out.mood = m.market && m.market.mood;
  } catch (e) { out.error = e.message; }
  try {
    const idx = await getIndex(ctx, null, { refresh: false, maxAgeMs: opts.maxAgeMs });
    for (const it of idx.items) {
      if (it.trend) out.indices[it.code] = { aboveMA20: it.trend.aboveMA20, maAlignment: it.trend.maAlignment, close: it.trend.close, maGapPct: it.trend.maGapPct };
    }
  } catch (e) { if (!out.error) out.error = e.message; }
  if (out.error && !opts.allowStale) throw new Error(out.error);
  out.factor = envPositionFactor({ mood: out.mood, indices: out.indices });
  try { ctx.store.quant.saveMarketSnapshot('environment', out, { tradeDate: todayOrLastTradingDate() }); } catch (e) { /* ignore */ }
  return out;
}

module.exports = {
  getMarket, getIndex, getSectors, getFundflow, getRank, getLhb, getFundamental, getTurnover, getEnvironment,
  loadMarketRaw, normalizeMarketData, moodLabel, pctOf, parseCnMoney, fillAverage, RANK_KINDS, todayOrLastTradingDate,
};
