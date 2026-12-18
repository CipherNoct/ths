// src/services/portfolio-service.js — 持仓台账 / 交易 / 止损固化 / 组合风控 / 仓位计算
const { inferMarket, isBoardIndex, priceDigits } = require('../core/quote-format');
const { applyTrade, summarizePosition, portfolioSummary } = require('../core/portfolio');
const { calcStopTarget } = require('../core/position');
const { computeRisk } = require('../core/portfolio-risk');
const {
  estimateFee, checkLot, checkT1, checkPositionCap, checkRiskPerTrade,
} = require('../core/iron-rules');
const { toBeijingClock } = require('../core/trading-hours');
const { loadKline, ttlMsForPeriod } = require('./kline-service');
const { resolveName } = require('./search-service');
const { fetchQuotes, getLatestQuotes } = require('./quote-service');

const beijingToday = () => toBeijingClock().dateStr;
const roundPrice = (v, code, market) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  const p = Math.pow(10, priceDigits(code, market || inferMarket(code)));
  return Math.round(n * p) / p;
};
function strictNumber(v, name, { int = false, min = 0, allowZero = false } = {}) {
  const raw = typeof v === 'string' ? v.trim() : v;
  if (raw === '' || raw == null) throw new Error(`${name} 必须为数字`);
  if (typeof raw === 'string' && !/^-?\d+(?:\.\d+)?$/.test(raw)) throw new Error(`${name} 格式不正确`);
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`${name} 必须为有限数字`);
  if (int && !Number.isInteger(n)) throw new Error(`${name} 必须为整数`);
  if (allowZero ? n < min : n <= min) throw new Error(`${name} 必须${allowZero ? '≥' : '>'} ${min}`);
  return n;
}
function withTx(ctx, fn) {
  ctx.store.db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    ctx.store.db.exec('COMMIT');
    return r;
  } catch (e) {
    try { ctx.store.db.exec('ROLLBACK'); } catch (e2) { /* ignore */ }
    throw e;
  }
}

function resolveCapital(ctx, override) {
  if (override != null && Number(override) > 0) return Number(override);
  const st = ctx.store.settings.get('account', null);
  if (st && Number(st.capital) > 0) return Number(st.capital);
  const cfg = (ctx.config && ctx.config.account) || {};
  if (Number(cfg.capital) > 0) return Number(cfg.capital);
  if (Number(cfg.cash) > 0) {
    const cost = ctx.store.portfolio.positionsList().reduce((s, p) => s + (Number(p.qty) || 0) * (Number(p.avgCost) || 0), 0);
    return Number(cfg.cash) + cost;
  }
  return 0;
}

async function getPrices(ctx, codes, opts = {}) {
  const items = (codes || []).map(code => ({ code, market: inferMarket(code) || '' })).filter(it => it.market);
  if (!items.length) return {};
  try {
    const rows = await fetchQuotes(ctx, items, { source: opts.source, allowStale: true });
    const map = {};
    for (const q of rows) {
      if (q && q.price != null && Number(q.price) > 0) map[q.code] = q;
    }
    return map;
  } catch (e) {
    const map = {};
    for (const q of getLatestQuotes(ctx, codes)) {
      if (q && q.price != null && Number(q.price) > 0) map[q.code] = q;
    }
    return map;
  }
}

async function listPositions(ctx, opts = {}) {
  const positions = ctx.store.portfolio.positionsList().filter(p => (Number(p.qty) || 0) > 0);
  const prices = await getPrices(ctx, positions.map(p => p.code), { source: opts.source });
  const capital = resolveCapital(ctx, opts.capital);
  const summaries = positions.map(p => {
    const mkt = prices[p.code] || ctx.store.quotes.getLatest(p.code) || null;
    const s = summarizePosition(p, mkt);
    const stop = p.stopPrice != null ? Number(p.stopPrice) : null;
    const stopBroken = !!(mkt && mkt.price != null && stop != null && Number(mkt.price) <= stop);
    const stopDistPct = stop != null && s.price > 0 ? ((s.price - stop) / s.price) * 100 : null;
    const stopDistBelowPct = stop != null && s.price > 0 ? ((stop - s.price) / s.price) * 100 : null;
    const marketValue = s.qty * (s.price || 0);
    const capInfo = capital > 0 ? checkPositionCap(marketValue, capital) : { ok: true, pct: null, msg: null };
    const riskAmount = stop != null && s.price != null ? Math.max(0, (s.price - stop) * s.qty) : null;
    const riskInfo = capital > 0 && stop != null
      ? checkRiskPerTrade({ entry: s.price, stop, qty: s.qty, totalCapital: capital })
      : { ok: true, riskPct: null, riskAmount, msg: null };
    return {
      ...s,
      stop,
      stopSource: p.stopSource || null,
      stopSetAt: p.stopSetAt || null,
      stopBroken,
      stopDistPct,
      stopDistBelowPct,
      violationStreak: p.violationStreak || 0,
      violationStart: p.violationStart || null,
      lastViolationDate: p.lastViolationDate || null,
      positionPct: capital > 0 ? (marketValue / capital) * 100 : null,
      marketValue,
      capWarning: capInfo.ok ? null : capInfo.msg,
      riskAmount,
      riskPct: riskInfo.riskPct,
      riskWarning: riskInfo.ok ? null : riskInfo.msg,
      quoteSource: mkt ? (mkt.source || null) : null,
      quoteAsOf: mkt ? (mkt.asOf || null) : null,
      quoteStale: !!(mkt && mkt.stale),
    };
  });
  const total = portfolioSummary(summaries);
  try {
    const tradeRealized = ctx.store.portfolio.sumRealized();
    const posRealized = positions.reduce((s, p) => s + (Number(p.realizedPnl) || 0), 0);
    total.realizedPnl = tradeRealized !== 0 ? tradeRealized : posRealized;
  } catch (e) { /* ignore */ }
  total.capital = capital || null;
  total.positionPct = capital > 0 ? (total.marketValue / capital) * 100 : null;
  total.stopBrokenCount = summaries.filter(s => s.stopBroken).length;
  total.overCapCount = summaries.filter(s => s.capWarning).length;
  total.overRiskCount = summaries.filter(s => s.riskWarning).length;
  return { positions: summaries, total, capital: capital || null };
}

async function addPosition(ctx, input = {}) {
  const code = String(input.code || '').trim();
  if (!/^\d{6}$/.test(code)) throw new Error('股票代码应为 6 位数字');
  if (isBoardIndex(code)) throw new Error(`${code} 是同花顺板块指数，不可直接买入——板块指数仅供观察强弱`);
  const market = input.market != null && String(input.market) !== '' ? String(input.market) : (inferMarket(code) || '17');
  const qty = strictNumber(input.qty, '数量', { int: true, min: 0 });
  const rawPrice = strictNumber(input.price, '价格', { min: 0 });
  const price = roundPrice(rawPrice, code, market);
  if (!(price > 0)) throw new Error('价格必须为正数');
  const warnings = [];
  const lot = checkLot(code, qty, 'buy');
  if (!lot.ok) warnings.push(`整手提示: ${lot.msg}`);

  const prev0 = ctx.store.portfolio.positionGet(code);
  const name = input.name || (prev0 && prev0.name) || (await resolveName(ctx, code)) || code;
  let stopPrice = null;
  let stopSource = null;
  let stopWarn = null;
  if (input.stop != null && input.stop !== '') {
    stopPrice = strictNumber(input.stop, '止损价', { min: 0 });
    stopPrice = roundPrice(stopPrice, code, market);
    stopSource = '手动';
  } else if (!prev0) {
    try {
      const bars = await loadKline(ctx, {
        code, market, period: 'day', count: 250, adjust: 'forward',
      }, { maxAgeMs: ttlMsForPeriod(ctx.config, 'day'), excludeForming: true });
      if (bars && bars.length >= 30) {
        const st = calcStopTarget(bars, { price });
        stopPrice = roundPrice(st.stopPrice, code, market);
        stopSource = st.stopSource;
      } else warnings.push('K线数据不足，未能固化止损');
    } catch (e) {
      stopWarn = `未能固化止损（K线获取失败: ${e.message}）`;
      warnings.push(stopWarn);
    }
  }
  const feeInfo = estimateFee({ action: 'buy', qty, price });
  let fee;
  if (input.fee != null && input.fee !== '') fee = strictNumber(input.fee, '费用', { min: 0, allowZero: true });
  else fee = feeInfo.total;
  const date = input.date || beijingToday();
  const trade = {
    code, name, market, action: 'buy', qty, price, fee, date, note: input.note || null,
    stopPrice, stopSource,
  };
  // 所有 await 完成后再读取最新持仓，避免并发买入互相覆盖；持仓+流水事务写入
  let pos;
  withTx(ctx, () => {
    const prev = ctx.store.portfolio.positionGet(code);
    const prevTrades = prev ? ctx.store.portfolio.tradesByCode(code).slice().reverse() : [];
    pos = applyTrade(prev ? { ...prev, trades: prevTrades } : null, trade);
    ctx.store.portfolio.positionUpsert(pos);
    ctx.store.portfolio.appendTrade({
      ...trade, stopPrice: pos.stopPrice, stopSource: pos.stopSource, source: 'portfolio',
    });
  });

  const capital = resolveCapital(ctx, input.capital);
  if (capital > 0) {
    const mv = pos.qty * price;
    const cap = checkPositionCap(mv, capital);
    if (!cap.ok) warnings.push(cap.msg);
    const risk = checkRiskPerTrade({ entry: price, stop: pos.stopPrice, qty, totalCapital: capital });
    if (!risk.ok) warnings.push(risk.msg);
  }
  if (pos.stopPrice == null && !prev0 && !stopWarn) warnings.push('未设止损，建议补设');
  return { position: pos, fee, warnings, capital: capital || null, name };
}

async function sellPosition(ctx, input = {}) {
  const code = String(input.code || '').trim();
  const qty = strictNumber(input.qty, '数量', { int: true, min: 0 });
  const date = input.date || beijingToday();
  let feeInput = null;
  if (input.fee != null && input.fee !== '') feeInput = strictNumber(input.fee, '费用', { min: 0, allowZero: true });
  let result;
  withTx(ctx, () => {
    const pos = ctx.store.portfolio.positionGet(code);
    if (!pos) throw new Error(`未持有 ${code}`);
    const market = pos.market || inferMarket(code) || '17';
    const price = roundPrice(strictNumber(input.price, '价格', { min: 0 }), code, market);
    if (!(price > 0)) throw new Error('价格必须为正数');
    if (qty > pos.qty) throw new Error(`卖出数量 ${qty} 超过持仓 ${pos.qty}`);
    const posWithTrades = { ...pos, trades: ctx.store.portfolio.tradesByCode(code).slice().reverse() };
    const t1 = checkT1(posWithTrades, qty, date);
    if (!t1.ok) throw new Error(t1.msg);
    const feeInfo = estimateFee({ action: 'sell', qty, price });
    const fee = feeInput != null ? feeInput : feeInfo.total;
    const next = applyTrade(posWithTrades, { code, name: pos.name, market, action: 'sell', qty, price, fee, date, note: input.note || null });
    const realized = next.realizedPnl - pos.realizedPnl;
    if (next.qty === 0) ctx.store.portfolio.positionRemove(code);
    else ctx.store.portfolio.positionUpsert(next);
    ctx.store.portfolio.appendTrade({
      code, name: pos.name, action: 'sell', qty, price, fee, date, note: input.note || null,
      realized, source: 'portfolio',
    });
    result = { code, qty, price, fee, realized, remainingQty: next.qty, closed: next.qty === 0, position: next.qty === 0 ? null : next };
  });
  return result;
}

function updateStop(ctx, code, stop, opts = {}) {
  const pos = ctx.store.portfolio.positionGet(code);
  if (!pos) throw new Error(`未持有 ${code}`);
  const sp = parseFloat(stop);
  if (!(sp > 0)) throw new Error('止损价必须为正数');
  const next = {
    ...pos,
    stopPrice: roundPrice(sp, code, pos.market),
    stopSource: opts.source || '手动',
    stopSetAt: new Date().toISOString(),
    violationStreak: 0,
    violationStart: null,
    lastViolationDate: null,
    lastRecoveryDate: null,
  };
  return ctx.store.portfolio.positionUpsert(next);
}

function removePosition(ctx, code) {
  const ok = ctx.store.portfolio.positionRemove(String(code));
  if (!ok) throw new Error(`持仓中不存在 ${code}`);
  return true;
}

function clearPositions(ctx) {
  ctx.store.portfolio.positionsClear();
  return true;
}

async function getPositionRisk(ctx, code, opts = {}) {
  const pos = ctx.store.portfolio.positionGet(String(code));
  if (!pos) throw new Error(`未持有 ${code}`);
  const market = inferMarket(code) || '17';
  const bars = await loadKline(ctx, { code: String(code), market, period: 'day', count: opts.count || 250, adjust: 'forward' }, {
    maxAgeMs: ttlMsForPeriod(ctx.config, 'day'), excludeForming: true, refresh: !!opts.refresh,
  });
  const q = ctx.store.quotes.getLatest(String(code));
  const price = opts.price != null ? Number(opts.price) : ((q && q.price) || (bars[bars.length - 1] && bars[bars.length - 1].close));
  const st = calcStopTarget(bars, { price, stop: opts.stop, target: opts.target });
  const solid = pos.stopPrice != null ? Number(pos.stopPrice) : null;
  const solidDist = solid != null && price > 0 ? ((price - solid) / price) * 100 : null;
  const solidBroken = solid != null && price != null && price <= solid;
  const capital = resolveCapital(ctx, opts.capital);
  let capInfo = null, riskInfo = null;
  if (capital > 0) {
    const mv = pos.qty * price;
    capInfo = { ...checkPositionCap(mv, capital), capital, marketValue: mv };
    riskInfo = { ...checkRiskPerTrade({ entry: pos.avgCost, stop: solid || st.stopPrice, qty: pos.qty, totalCapital: capital }) };
  }
  return {
    code: String(code), name: pos.name, qty: pos.qty, avgCost: pos.avgCost, price,
    stopSolid: solid, stopSolidSource: pos.stopSource || null,
    stopSolidDistPct: solidDist, stopBroken: solidBroken,
    violationStreak: pos.violationStreak || 0,
    capital, positionCap: capInfo, riskPerTrade: riskInfo, ...st,
  };
}

async function getPortfolioRisk(ctx, opts = {}) {
  const count = Math.min(500, Math.max(30, Number(opts.count) || 120));
  let items;
  let weights = opts.weights || null;
  let mode = '等权纸面组合';

  if (Array.isArray(opts.codes) && opts.codes.length) {
    items = opts.codes.map(c => ({ code: String(c), name: ctx.store.watchlist.getName(c) || c }));
    if (weights) mode = '自定义权重';
  } else {
    const positions = ctx.store.portfolio.positionsList().filter(p => (Number(p.qty) || 0) > 0);
    const prices = Object.fromEntries(getLatestQuotes(ctx, positions.map(p => p.code)).map(q => [q.code, q.price]));
    if (positions.length) {
      items = positions.map(p => ({ code: p.code, name: p.name || p.code }));
      // 按持仓市值权重
      weights = {};
      for (const p of positions) weights[p.code] = p.qty * (prices[p.code] || p.avgCost || 0);
      mode = '持仓市值权重';
    } else {
      const wl = ctx.store.watchlist.list();
      if (!wl.length) throw new Error('池为空：请先添加自选股或指定 codes');
      items = wl.map(w => ({ code: w.code, name: w.name || w.code }));
    }
  }
  const stocks = [];
  const skipped = [];
  for (const it of items) {
    if (isBoardIndex(it.code)) { skipped.push(it.code); continue; }
    let bars = null;
    try {
      bars = await loadKline(ctx, {
        code: it.code, market: inferMarket(it.code) || '17', period: 'day', count, adjust: 'forward',
      }, { maxAgeMs: ttlMsForPeriod(ctx.config, 'day'), excludeForming: true, refresh: !!opts.refresh });
    } catch (e) { bars = null; }
    if (bars && bars.length >= 45) stocks.push({ code: it.code, name: it.name, bars });
    else skipped.push(it.code);
  }
  if (!stocks.length) throw new Error('无足够日K数据（≥45 根），请先刷新 K 线');
  const res = computeRisk({ stocks, weights, n: count });
  return {
    pool: items.map(i => i.code),
    weightsMode: mode,
    skipped,
    ...res,
    positionCount: ctx.store.portfolio.positionsList().filter(p => p.qty > 0).length,
  };
}

/** 交易流水 */
function listTrades(ctx, opts = {}) {
  let trades = ctx.store.portfolio.listTrades({ code: opts.code, limit: opts.limit });
  const start = opts.startDate, end = opts.endDate;
  if (start) trades = trades.filter(t => String(t.date).slice(0, 10) >= start);
  if (end) trades = trades.filter(t => String(t.date).slice(0, 10) <= end);
  return trades;
}

/**
 * 止损破位违规计数（按交易日幂等），供 daily / poller 调用。
 * @param {object} quotesMap code -> {price}
 * @returns {Array<{code,name,stopPrice,price,broken,streak,justRecovered}>}
 */
function trackStopViolations(ctx, quotesMap, dataDate) {
  const date = dataDate || beijingToday();
  const out = [];
  for (const pos of ctx.store.portfolio.positionsList()) {
    if (!(Number(pos.qty) > 0)) continue;
    const price = quotesMap && quotesMap[pos.code] ? Number(quotesMap[pos.code].price) : null;
    const stopPrice = pos.stopPrice != null ? Number(pos.stopPrice) : null;
    if (price == null || !(price > 0) || stopPrice == null) {
      out.push({ code: pos.code, name: pos.name || pos.code, stopPrice, price, broken: false, streak: pos.violationStreak || 0, justRecovered: false });
      continue;
    }
    const broken = price <= stopPrice;
    const justRecovered = !broken && (pos.violationStreak || 0) > 0 && pos.lastRecoveryDate !== date;
    const next = { ...pos };
    let changed = false;
    if (broken) {
      if (pos.lastViolationDate !== date) {
        next.violationStreak = (pos.violationStreak || 0) + 1;
        next.lastViolationDate = date;
        if (!next.violationStart) next.violationStart = date;
        changed = true;
      }
    } else if (justRecovered) {
      next.violationStreak = 0;
      next.violationStart = null;
      next.lastRecoveryDate = date;
      next.lastViolationDate = null;
      changed = true;
    }
    if (changed) ctx.store.portfolio.positionUpsert(next);
    const streak = broken
      ? (pos.lastViolationDate === date ? (pos.violationStreak || 0) : (pos.violationStreak || 0) + 1)
      : 0;
    out.push({
      code: pos.code, name: pos.name || pos.code, stopPrice, price, broken,
      streak, justRecovered, violationStart: pos.violationStart || null,
    });
  }
  return out;
}

module.exports = {
  roundPrice, resolveCapital, getPrices, listPositions, addPosition, sellPosition, updateStop,
  removePosition, clearPositions, getPositionRisk, getPortfolioRisk, listTrades,
  trackStopViolations, beijingToday,
};
