// src/services/watchlist-service.js — 自选股服务
const { inferMarket, isBoardIndex } = require('../core/quote-format');
const { resolveName } = require('./search-service');

function list(ctx) {
  const wl = ctx.store.watchlist.list();
  const held = new Set(ctx.store.portfolio.positionsList().filter(p => p.qty > 0).map(p => p.code));
  return wl.map(w => ({ ...w, held: held.has(w.code), isBoard: isBoardIndex(w.code) }));
}

async function add(ctx, { code, name, market, groupName, group, tags, note, sortOrder } = {}) {
  let c = String(code || '').trim();
  if (!c) throw new Error('缺少股票代码');
  if (!/^\d{6}$/.test(c)) throw new Error('股票代码应为 6 位数字');
  const m = market != null && market !== '' ? String(market) : (inferMarket(c) || '');
  if (!m) throw new Error(`无法推断市场码 ${c}`);
  let nm = name || ctx.store.watchlist.getName(c) || '';
  if (!nm) nm = (await resolveName(ctx, c)) || '';
  if (!nm) {
    try {
      const { fetchQuote } = require('./quote-service');
      const q = await fetchQuote(ctx, c, { market: m, allowStale: false });
      if (q && q.name) nm = q.name;
    } catch (e) { /* 名称解析失败不阻塞 */ }
  }
  const ok = ctx.store.watchlist.add({
    code: c, name: nm, market: m, groupName: groupName || group || '默认', tags, note, sortOrder,
  });
  if (!ok) throw new Error(`自选股中已存在 ${c}`);
  return ctx.store.watchlist.get(c);
}

function update(ctx, code, patch = {}) {
  const ok = ctx.store.watchlist.update(String(code), patch);
  if (!ok) throw new Error(`自选股中不存在 ${code}`);
  return ctx.store.watchlist.get(code);
}

function remove(ctx, code) {
  const ok = ctx.store.watchlist.remove(String(code));
  if (!ok) throw new Error(`自选股中不存在 ${code}`);
  return true;
}

function clear(ctx) {
  ctx.store.watchlist.clear();
  return true;
}

function groups(ctx) {
  const map = new Map();
  for (const w of ctx.store.watchlist.list()) {
    const g = w.groupName || '默认';
    map.set(g, (map.get(g) || 0) + 1);
  }
  const out = [...map.entries()].map(([name, count]) => ({ name, count }));
  const posCount = ctx.store.portfolio.positionsList().filter(p => p.qty > 0).length;
  return out.concat(posCount ? [{ name: '持仓', count: posCount }] : []);
}

module.exports = { list, add, update, remove, clear, groups };
