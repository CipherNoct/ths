// src/services/search-service.js — 股票搜索与名称解析
// 顺序：Bridge 搜索（同花顺页面上下文）→ 直连候选词兜底（东方财富/腾讯，仅代码/名称/拼音）→ 本地名称缓存
const { escapeExpression, formatSearchRow } = require('../core/quote-format');
const { httpGet } = require('../datasource/net');

function isSupportedCode(code) {
  // A 股个股（6/0/3）+ 沪/深基金 ETF（5 / 15 / 16），与核心 inferMarket 口径一致
  return /^\d{6}$/.test(code) && (/^[603]/.test(code) || /^5/.test(code) || /^1[56]/.test(code));
}

function marketLabelFor(code, fallback) {
  const c = String(code);
  if (/^5/.test(c)) return '沪基金';
  if (/^1[56]/.test(c)) return '深基金';
  if (/^6/.test(c)) return '沪A';
  if (/^[03]/.test(c)) return '深A';
  return fallback || 'A股';
}

/** 东方财富候选词 JSON → 统一 rows（纯函数，便于单测） */
function parseEastmoneySuggest(json) {
  const list = (json && json.QuotationCodeTable && json.QuotationCodeTable.Data) || [];
  const out = [];
  const seen = new Set();
  for (const it of list) {
    if (!it || !it.Code) continue;
    const code = String(it.Code).trim();
    if (!isSupportedCode(code) || seen.has(code)) continue;
    if (it.Classify && !['AStock', 'Fund'].includes(it.Classify)) continue;
    seen.add(code);
    out.push({
      code,
      name: String(it.Name || '').trim(),
      spell: String(it.PinYin || '').toLowerCase(),
      market: marketLabelFor(code, it.SecurityTypeName),
    });
  }
  return out;
}

/** 腾讯 smartbox 文本 → 统一 rows（纯函数，便于单测） */
function parseTencentSmartbox(text) {
  const m = String(text || '').match(/v_hint="([\s\S]*)"/);
  if (!m) return [];
  const out = [];
  const seen = new Set();
  for (const part of m[1].split('^')) {
    const f = part.split('~');
    if (f.length < 4) continue;
    const mk = f[0];
    const code = String(f[1] || '').trim();
    const name = String(f[2] || '').trim();
    const spell = String(f[3] || '').trim().toLowerCase();
    const type = f[4] || '';
    if (!/^(sh|sz|bj)$/.test(mk) || !isSupportedCode(code) || seen.has(code)) continue;
    if (!(type.includes('GP-A') || /ETF|LOF|基金/.test(type))) continue;
    seen.add(code);
    out.push({ code, name, spell, market: marketLabelFor(code, mk === 'sh' ? '沪A' : mk === 'sz' ? '深A' : '北A') });
  }
  return out;
}

async function searchBridge(ctx, kw) {
  const data = await ctx.loggedCall('search', { keyword: kw }, `window.__ths.searchStock('${escapeExpression(kw)}')`);
  const head = data && data.head;
  return ((data && data.body) || []).map(r => formatSearchRow(r, head)).filter(r => r && r.code);
}

async function searchDirect(kw) {
  // 1) 东方财富候选词（返回 code/name/拼音/A股分类）
  try {
    const url = `https://searchapi.eastmoney.com/api/suggest/get?input=${encodeURIComponent(kw)}&type=14&token=D43BF722C8E33BDC906FB84D85E326E8&count=12`;
    const text = (await httpGet(url, { timeoutMs: 8000 })).toString('utf8');
    const rows = parseEastmoneySuggest(JSON.parse(text));
    if (rows.length) return rows;
  } catch (e) { /* 尝试下一兜底 */ }
  // 2) 腾讯 smartbox
  try {
    const url = `https://smartbox.gtimg.cn/s3/?v=2&q=${encodeURIComponent(kw)}&t=all`;
    const text = (await httpGet(url, { timeoutMs: 8000 })).toString('utf8');
    const rows = parseTencentSmartbox(text);
    if (rows.length) return rows;
  } catch (e) { /* ignore */ }
  return [];
}

function searchLocal(ctx, kw) {
  const q = String(kw || '').trim().toLowerCase();
  if (!q) return [];
  const out = [];
  const seen = new Set();
  const push = (code, name) => {
    if (!code || seen.has(code)) return;
    if (!String(code).includes(q) && !String(name || '').toLowerCase().includes(q)) return;
    seen.add(code);
    out.push({ code: String(code), name: name || String(code), spell: '', market: '本地' });
  };
  for (const w of ctx.store.watchlist.list()) push(w.code, w.name);
  for (const [code, name] of Object.entries(ctx.store.watchlist.allNames())) push(code, name);
  return out;
}

async function search(ctx, keyword) {
  const kw = String(keyword || '').trim();
  if (!kw) throw new Error('缺少搜索关键词');
  let rows = [];
  let bridgeErr = null;
  try {
    rows = await searchBridge(ctx, kw);
  } catch (e) { bridgeErr = e; }
  const allowFallback = !(ctx.config && ctx.config.dataSource && ctx.config.dataSource.searchFallback === false);
  if (!rows.length && allowFallback) {
    try { rows = await searchDirect(kw); } catch (e) { /* ignore */ }
  }
  if (!rows.length) rows = searchLocal(ctx, kw);
  for (const r of rows) {
    if (r.code && r.name) {
      try { ctx.store.watchlist.setName(r.code, r.name); } catch (e) { /* ignore */ }
    }
  }
  if (!rows.length && bridgeErr && !/NetworkError|Failed to fetch|未启动|ECONNREFUSED/.test(bridgeErr.message || '')) {
    throw bridgeErr;
  }
  return rows;
}

async function resolveName(ctx, code) {
  const c = String(code);
  const hit = ctx.store.watchlist.getName(c);
  if (hit && hit !== c) return hit;
  const w = ctx.store.watchlist.get(c);
  if (w && w.name && w.name !== c) { try { ctx.store.watchlist.setName(c, w.name); } catch (e) { /* ignore */ } return w.name; }
  const q = ctx.store.quotes.getLatest(c);
  if (q && q.name && q.name !== c) { try { ctx.store.watchlist.setName(c, q.name); } catch (e) { /* ignore */ } return q.name; }
  try {
    const rows = await search(ctx, c);
    const hitRow = rows.find(r => String(r.code) === c);
    const name = (hitRow && hitRow.name) || (rows[0] && rows[0].name) || null;
    if (name) ctx.store.watchlist.setName(c, name);
    return name;
  } catch (e) {
    return null;
  }
}

async function codeExists(ctx, code) {
  try {
    const rows = await search(ctx, String(code));
    return rows.some(r => String(r.code) === String(code)) || rows.length > 0;
  } catch (e) {
    return null;
  }
}

module.exports = {
  search, resolveName, codeExists,
  parseEastmoneySuggest, parseTencentSmartbox, searchDirect, searchLocal,
};
