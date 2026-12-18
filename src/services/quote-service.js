// src/services/quote-service.js — 实时行情 / 分时服务
const { inferMarket } = require('../core/quote-format');
const { toBeijingClock, latestExpectedTradingDate } = require('../core/trading-hours');

function activeTradeDate(asOf) {
  if (asOf) {
    const m = String(asOf).match(/^(\d{4}-\d{2}-\d{2})/);
    if (m) return m[1];
  }
  const clk = toBeijingClock();
  if (clk.wd === 0 || clk.wd === 6) return latestExpectedTradingDate();
  if (clk.minutes < 9 * 60 + 25) return latestExpectedTradingDate();
  return clk.dateStr;
}

function normalizeItem(it) {
  const code = String(it.code || '').trim();
  const market = it.market != null && String(it.market) !== '' ? String(it.market) : (inferMarket(code) || '');
  return { code, market };
}

/** 单只行情（带名称补全与落库） */
async function fetchQuote(ctx, code, opts = {}) {
  const c = String(code).trim();
  const market = opts.market != null && String(opts.market) !== '' ? String(opts.market) : inferMarket(c);
  if (!market) throw new Error(`无法推断市场码 ${c}，请指定 market`);
  const ds = ctx.dataSource(opts.source);
  let row;
  try {
    row = await ds.quote({ code: c, market });
  } catch (e) {
    // 降级：使用最后一次快照
    const cached = ctx.store.quotes.getLatest(c);
    if (cached && opts.allowStale !== false) return { ...cached, stale: true };
    throw e;
  }
  if (!row || row.price == null) {
    const cached = ctx.store.quotes.getLatest(c);
    if (cached && opts.allowStale !== false) return { ...cached, stale: true };
    throw new Error(`未返回有效行情 ${c}`);
  }
  const name = row.name || ctx.store.watchlist.getName(c) || (ctx.store.watchlist.get(c) || {}).name || '';
  if (name && !ctx.store.watchlist.getName(c)) { try { ctx.store.watchlist.setName(c, name); } catch (e) { /* ignore */ } }
  const out = { ...row, code: c, market: String(row.market || market), name };
  try { ctx.store.quotes.upsertQuote(out); } catch (e) { ctx.logger.warn('quotes_latest 写入失败', e.message); }
  return out;
}

/** 批量行情：一次批量拉取 + 名称补全 + 落库 */
async function fetchQuotes(ctx, items, opts = {}) {
  const list = (items || []).map(normalizeItem).filter(it => it.code && it.market);
  if (!list.length) return [];
  const ds = ctx.dataSource(opts.source);
  let rows;
  try {
    rows = await ds.quotes(list);
  } catch (e) {
    if (opts.allowStale !== false) {
      const cached = ctx.store.quotes.listLatest(list.map(i => i.code));
      if (cached.length) return cached.map(q => ({ ...q, stale: true }));
    }
    throw e;
  }
  const nameMap = {};
  for (const w of ctx.store.watchlist.list()) nameMap[w.code] = w.name;
  for (const p of ctx.store.portfolio.positionsList()) if (p.name && !nameMap[p.code]) nameMap[p.code] = p.name;
  const out = [];
  for (const r of rows || []) {
    if (!r || !r.code) continue;
    const code = String(r.code);
    const name = r.name || nameMap[code] || ctx.store.watchlist.getName(code) || '';
    const row = { ...r, code, name, market: r.market != null ? String(r.market) : (list.find(i => i.code === code) || {}).market || '' };
    if (name && !ctx.store.watchlist.getName(code)) { try { ctx.store.watchlist.setName(code, name); } catch (e) { /* ignore */ } }
    out.push(row);
  }
  try { ctx.store.quotes.upsertQuotes(out); } catch (e) { ctx.logger.warn('quotes_latest 批量写入失败', e.message); }
  return out;
}

function getLatestQuotes(ctx, codes) {
  return ctx.store.quotes.listLatest(codes);
}

function getQuote(ctx, code) {
  return ctx.store.quotes.getLatest(code);
}

/** 分时：缓存 + 拉取 + 落库（补 avgPrice） */
async function fetchTrend(ctx, code, opts = {}) {
  const c = String(code).trim();
  const market = opts.market != null && String(opts.market) !== '' ? String(opts.market) : (inferMarket(c) || '');
  if (!market) throw new Error(`无法推断市场码 ${c}，请指定 market`);
  const count = Math.max(0, Number(opts.count) || 0);
  const refresh = !!opts.refresh;

  if (!refresh) {
    const dates = ctx.store.quotes.listTrendDates(c, 1);
    const date = dates[0] || activeTradeDate();
    const cached = ctx.store.quotes.getTrend(c, date);
    if (cached.length) {
      const pts = count > 0 ? cached.slice(-count) : cached;
      return { code: c, tradeDate: date, points: pts, source: 'cache', asOf: null, cached: true };
    }
  }

  const ds = ctx.dataSource(opts.source);
  let rows;
  try {
    rows = await ds.trend({ code: c, market, count });
  } catch (e) {
    const dates = ctx.store.quotes.listTrendDates(c, 1);
    if (dates[0]) {
      const cached = ctx.store.quotes.getTrend(c, dates[0]);
      if (cached.length) return { code: c, tradeDate: dates[0], points: cached, source: 'cache', asOf: null, cached: true, stale: true };
    }
    throw e;
  }
  if (!rows || !rows.length) throw new Error('未返回分时数据');

  // 计算均价（若数据源未给）：累计成交额/累计成交量
  let cumAmt = 0, cumVol = 0;
  const points = rows.map(p => {
    const amount = p.amount != null ? Number(p.amount) : null;
    const volume = p.volume != null ? Number(p.volume) : null;
    let avgPrice = p.avgPrice != null ? Number(p.avgPrice) : null;
    if (avgPrice == null) {
      if (amount != null && amount > 0) cumAmt += amount;
      if (volume != null && volume > 0) cumVol += volume;
      avgPrice = cumVol > 0 ? cumAmt / cumVol : null;
    }
    return { time: p.time, price: p.price, volume, amount, avgPrice };
  });
  const tradeDate = activeTradeDate(rows.asOf);
  try { ctx.store.quotes.saveTrend(c, tradeDate, points); } catch (e) { ctx.logger.warn('分时写入失败', e.message); }
  const sliced = count > 0 ? points.slice(-count) : points;
  return { code: c, tradeDate, points: sliced, source: rows.source || null, asOf: rows.asOf || null };
}

module.exports = { fetchQuote, fetchQuotes, getLatestQuotes, getQuote, fetchTrend, activeTradeDate, normalizeItem };
