// src/services/daily-service.js — 每日监控快照 / 复盘统计 / 经验规则 / 回放 / 池建议
const {
  computeOutcomes, computeStats, generateSuggestions, generateRules, BUCKETS,
} = require('../core/daily-review');
const { buildReplaySnapshots } = require('../core/replay');
const { analyzeBars } = require('../core/indicators');
const { detectPatterns, recentPatterns } = require('../core/patterns');
const { detectSR } = require('../core/support-resistance');
const { scoreBars } = require('../core/score');
const { buildSummary } = require('../core/summary');
const { inferMarket, isBoardIndex } = require('../core/quote-format');
const { toBeijingClock, latestExpectedTradingDate } = require('../core/trading-hours');
const { loadKline, ttlMsForPeriod } = require('./kline-service');
const { resolveName } = require('./search-service');
const { fetchQuotes } = require('./quote-service');
const { getMarket, getIndex, getSectors, getFundflow, getLhb } = require('./market-service');
const { listPositions, trackStopViolations } = require('./portfolio-service');

const DAY_MS = 24 * 60 * 60 * 1000;
const pad2 = n => String(n).padStart(2, '0');

function bjDaysAgo(n, nowMs = Date.now()) {
  const clk = toBeijingClock(nowMs);
  const t = Date.UTC(clk.year, clk.month - 1, clk.day) - n * DAY_MS;
  const d = new Date(t);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function parseCodes(codes) {
  const arr = Array.isArray(codes) ? codes : String(codes || '').split(',');
  return arr.map(s => String(s).trim()).filter(Boolean).map(code => ({
    code, name: code, market: inferMarket(code) || '',
  }));
}

/** 池：指定 codes（并入持仓）或 自选 ∪ 持仓 */
function resolveDailyPool(ctx, opts = {}) {
  let items;
  if (opts.codes) {
    items = parseCodes(opts.codes);
  } else {
    items = ctx.store.watchlist.list().filter(w => w.enabled !== false).map(w => ({
      code: w.code, name: w.name || ctx.store.watchlist.getName(w.code) || w.code, market: w.market || inferMarket(w.code) || '',
    }));
  }
  const seen = new Set(items.map(i => String(i.code)));
  for (const p of ctx.store.portfolio.positionsList()) {
    if (!(Number(p.qty) > 0) || seen.has(p.code)) continue;
    seen.add(p.code);
    items.push({ code: String(p.code), name: p.name || ctx.store.watchlist.getName(p.code) || String(p.code), market: p.market || inferMarket(p.code) || '', held: true });
  }
  return items;
}

function flatFromRow(row) {
  const s = { ...(row.snapshot || {}) };
  s.code = s.code || row.code;
  s.date = s.date || row.tradeDate;
  s.outcome = row.outcome || s.outcome || null;
  delete s.origin;
  s.origin = row.origin;
  return s;
}

function loadLiveFlat(ctx, { since, code } = {}) {
  let rows = ctx.store.quant.listAllDailySnapshots('live');
  if (code) rows = rows.filter(r => r.code === String(code));
  if (since) rows = rows.filter(r => r.tradeDate >= since);
  return rows.map(flatFromRow);
}

function loadReplayFlat(ctx, { code } = {}) {
  let rows = ctx.store.quant.listAllDailySnapshots('replay');
  if (code) rows = rows.filter(r => r.code === String(code));
  return rows.map(flatFromRow);
}

function calendarsFromDb(ctx, codes) {
  const limit = latestExpectedTradingDate();
  const m = new Map();
  for (const code of codes) {
    const bars = ctx.store.klines.getBars(code, 'day', 'forward').filter(b => String(b.date) <= limit);
    if (bars.length >= 30) m.set(code, bars);
  }
  return m;
}

function backfillOutcomes(ctx, calendars) {
  const rows = ctx.store.quant.listAllDailySnapshots('live');
  const byCode = new Map();
  for (const r of rows) {
    if (!byCode.has(r.code)) byCode.set(r.code, []);
    byCode.get(r.code).push(flatFromRow(r));
  }
  let filled = 0;
  for (const [code, snaps] of byCode) {
    const bars = calendars ? calendars.get(code) : null;
    const computed = computeOutcomes(snaps, { bars });
    const origByDate = new Map(snaps.map(s => [s.date, s.outcome || null]));
    for (const row of computed) {
      if (!row.outcome) continue;
      const prev = origByDate.get(row.date);
      if (JSON.stringify(prev) !== JSON.stringify(row.outcome)) {
        try { ctx.store.quant.setDailyOutcome(row.date, code, row.outcome, 'live'); filled++; } catch (e) { /* ignore */ }
      }
    }
  }
  return filled;
}

async function fetchDirectionEnv(ctx) {
  const env = {};
  const warns = [];
  try {
    const sec = await getSectors(ctx, { type: 'industry', top: 100, sort: 'pct' });
    const rows = (sec.rows || []).filter(r => r.pct != null && r.name);
    const byPct = rows.slice().sort((a, b) => b.pct - a.pct);
    const byNet = rows.filter(r => r.netIn != null).sort((a, b) => b.netIn - a.netIn);
    const top = byPct.slice(0, 5);
    const strongest = top[0] || null;
    env.boardMood = {
      label: strongest ? (strongest.pct >= 2 ? '强' : strongest.pct >= 0.5 ? '中' : '弱') : null,
      topPct: strongest ? strongest.pct : null,
      topSector: strongest ? strongest.name : null,
      topCode: strongest ? strongest.code : null,
      topLead: strongest ? { code: strongest.leadCode, name: strongest.leadName, pct: strongest.leadPct } : null,
      topNet: byNet.slice(0, 3).map(r => ({ code: r.code, name: r.name, netIn: r.netIn })),
      leaders: top.map(r => ({ code: r.leadCode, name: r.leadName, sector: r.name, pct: r.pct })).filter(l => l.code),
    };
  } catch (e) { warns.push(`板块情绪获取失败: ${e.message}`); }
  try {
    const data = await getFundflow(ctx, { top: 50, refresh: true });
    const rows = (data.rows || []).filter(r => r.code && r.net != null).sort((a, b) => b.net - a.net);
    if (rows.length) {
      const positive = rows.filter(r => r.net > 0);
      const ratio = positive.length / rows.length;
      env.fundDir = {
        label: ratio >= 0.6 ? '进攻' : ratio >= 0.4 ? '分歧' : '流出',
        count: rows.length, positiveCount: positive.length, positiveRatio: ratio,
        sumNet: rows.reduce((s, r) => s + r.net, 0),
        topCodes: rows.slice(0, 5).map(r => ({ code: r.code, name: r.name, net: r.net })),
      };
    }
  } catch (e) { warns.push(`资金流获取失败: ${e.message}`); }
  try {
    const lhb = await getLhb(ctx, { top: 30 });
    const rows = lhb.rows || [];
    const instCount = rows.filter(r => (r.buyDealers || []).some(d => /机构/.test(d.name))).length;
    const netSum = rows.reduce((s, r) => s + (r.net || 0), 0);
    env.lhbJoin = {
      label: rows.length >= 10 ? (netSum > 0 ? '强' : '中性') : '弱',
      count: rows.length, netSum, instCount,
      topCodes: rows.slice(0, 5).map(r => ({ code: r.code, name: r.name, net: r.net })),
    };
  } catch (e) { warns.push(`龙虎榜获取失败: ${e.message}`); }
  return { env, warns };
}

function stockDirTag(dirEnv, code) {
  const c = String(code);
  const board = dirEnv && dirEnv.boardMood;
  const fund = dirEnv && dirEnv.fundDir;
  const lhb = dirEnv && dirEnv.lhbJoin;
  if (!board && !fund && !lhb) return null;
  const leader = ((board && board.leaders) || []).find(l => l.code === c);
  const fundTop = !!(fund && fund.topCodes && fund.topCodes.some(t => t.code === c));
  const lhbHit = ((lhb && lhb.topCodes) || []).find(t => t.code === c);
  const dir = { boardLeader: leader ? leader.sector : null, fundTop, lhb: lhbHit ? lhbHit.net : null };
  dir.dirCount = (dir.boardLeader ? 1 : 0) + (dir.fundTop ? 1 : 0) + (dir.lhb != null ? 1 : 0);
  return dir;
}

async function dailyRun(ctx, opts = {}) {
  const nowMs = opts.now || Date.now();
  const clk = toBeijingClock(nowMs);
  if (!opts.force && clk.wd >= 1 && clk.wd <= 5 && clk.minutes < 15 * 60 + 5) {
    throw new Error(`现在 ${pad2(clk.hour)}:${pad2(clk.min)}，日线尚未收盘（15:05 后完整）。可收盘后再跑或 force=true 强行生成`);
  }
  const items = resolveDailyPool(ctx, opts);
  if (!items.length) throw new Error('无股票可监控：请添加自选股或指定 codes');
  const count = Math.max(60, Number(opts.count) || 250);
  const sinceDays = Number(opts.sinceDays) || 90;
  const minN = Number(opts.minN) || 5;
  const delayMs = Math.max(0, Number(opts.delayMs) || 0);
  const warns = [];
  const weights = (ctx.config.score && ctx.config.score.weights) || null;

  // 1. 大盘环境
  let marketEnv = {};
  try {
    const m = await getMarket(ctx, { refresh: true });
    marketEnv = { ...(m.market || {}) };
  } catch (e) { warns.push(`大盘环境获取失败: ${e.message}`); }
  try {
    const idx = await getIndex(ctx, null, { refresh: true });
    const summ = {};
    for (const it of idx.items || []) if (it.trend) summ[it.code] = it.trend;
    if (Object.keys(summ).length) marketEnv.indices = summ;
  } catch (e) { warns.push(`大盘指数趋势获取失败: ${e.message}`); }
  // 方向环境
  let dirEnv = {};
  {
    const res = await fetchDirectionEnv(ctx);
    dirEnv = res.env;
    warns.push(...res.warns);
  }

  // 2. 估值
  const valuations = {};
  try {
    const rows = await fetchQuotes(ctx, items.map(it => ({ code: it.code, market: it.market || inferMarket(it.code) || '' })), {
      source: opts.source, allowStale: true,
    });
    for (const q of rows) valuations[q.code] = q;
  } catch (e) { warns.push(`批量行情获取失败: ${e.message}`); }

  // 3. 逐股分析 + 快照
  const snapshots = [];
  let runDate = null;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const market = it.market || inferMarket(it.code) || '';
    if (!market) { warns.push(`${it.code} 无法推断市场码`); continue; }
    try {
      const bars = await loadKline(ctx, {
        code: it.code, market, period: 'day', count, adjust: 'forward', source: opts.source,
      }, {
        maxAgeMs: ttlMsForPeriod(ctx.config, 'day'), refresh: !!opts.refresh, excludeForming: true,
      });
      if (bars.length < 30) throw new Error(`数据太少(${bars.length} 根)`);
      const last = bars[bars.length - 1];
      const a = analyzeBars(bars);
      const patterns = detectPatterns(bars);
      const score = scoreBars(bars, { analysis: a, patterns, weights });
      const sr = detectSR(bars);
      const summary = buildSummary(it.code, bars, { analysis: a, patterns, score, sr });
      const recent = recentPatterns(patterns, 3);
      const v = valuations[it.code];
      const name = (it.name && it.name !== it.code ? it.name : null) || (v && v.name) || (await resolveName(ctx, it.code)) || it.code;
      const snap = {
        code: it.code, name, isBoard: isBoardIndex(it.code), date: summary.date, close: summary.close,
        score: summary.score, signal: summary.signal,
        signalGrade: summary.signalGrade, signalLabel: summary.signalLabel, conflicts: summary.conflicts,
        factors: summary.factors, maAlignment: summary.maAlignment, macdStatus: summary.macdStatus,
        kdj: summary.kdj, rsi6: summary.rsi6, adx: summary.adx, dmi: summary.dmi, atrPct: summary.atrPct,
        support: summary.support, resistance: summary.resistance,
        patterns: recent.map(p => ({ label: p.label, direction: p.direction })),
        dayLow: last.low, dayHigh: last.high,
        pct: v && v.pct != null ? v.pct : null,
        pe: v && v.pe != null ? v.pe : null,
        turnoverRate: v && v.turnoverRate != null ? v.turnoverRate : null,
        volumeRatio: v && v.volumeRatio != null ? v.volumeRatio : null,
        marketEnv: opts.attachEnv !== false ? marketEnv : null,
        direction: opts.attachEnv !== false ? dirEnv : null,
      };
      const dir = stockDirTag(dirEnv, it.code);
      if (dir) snap.dir = dir;
      if (snap.date && (!runDate || snap.date > runDate)) runDate = snap.date;
      snapshots.push(snap);
      ctx.store.quant.upsertDailySnapshot(snap.date, it.code, snap, 'live');
    } catch (e) {
      warns.push(`${it.code} 分析失败: ${e.message}`);
    }
    if (delayMs && i < items.length - 1) await new Promise(r => setTimeout(r, delayMs));
  }
  if (!runDate) throw new Error(`所有股票分析失败：${warns.slice(0, 3).join('；')}`);

  // 数据日期守卫
  const priorDates = ctx.store.quant.listDailyDates('live');
  const lastSnapDate = priorDates.length ? priorDates[0] : null; // listDailyDates 为 DESC，首个即最新日期
  const expected = latestExpectedTradingDate(nowMs);
  if (runDate < expected) warns.push(`行情末根 ${runDate} 落后于最近交易日 ${expected}（数据源延迟/停牌），按 ${runDate} 记录`);
  if (lastSnapDate && runDate < lastSnapDate) warns.push(`行情日期 ${runDate} 早于已有快照 ${lastSnapDate}（数据陈旧，未改写环境）`);
  // 陈旧个股快照清理今日字段
  for (const snap of snapshots) {
    if (runDate && snap.date && snap.date < runDate) {
      snap.stale = true;
      snap.pct = null; snap.pe = null; snap.turnoverRate = null; snap.volumeRatio = null;
      warns.push(`${snap.code} K线停在 ${snap.date}（落后 ${runDate}），未写入今日涨跌/估值`);
      ctx.store.quant.upsertDailySnapshot(snap.date, snap.code, snap, 'live');
    }
  }

  // 4. 回填 outcome
  const allSnapsForCal = loadLiveFlat(ctx);
  const calendars = calendarsFromDb(ctx, [...new Set(allSnapsForCal.map(s => s.code))]);
  const filled = backfillOutcomes(ctx, calendars);

  // 5. 统计 + 建议 + 规则
  const sinceDate = bjDaysAgo(sinceDays, nowMs);
  const statSnaps = loadLiveFlat(ctx, { since: sinceDate });
  const stats = computeStats(statSnaps, { minN, calendars });

  let candidates = [];
  if (opts.candidates) {
    const candItems = parseCodes(opts.candidates);
    for (const cand of candItems) {
      const market = cand.market || inferMarket(cand.code) || '';
      try {
        if (!market) throw new Error('无法推断市场码');
        const bars = await loadKline(ctx, { code: cand.code, market, period: 'day', count, adjust: 'forward' }, {
          maxAgeMs: ttlMsForPeriod(ctx.config, 'day'), refresh: !!opts.refresh, excludeForming: true,
        });
        if (bars.length < 30) throw new Error('数据太少');
        const s = buildSummary(cand.code, bars);
        candidates.push({
          code: cand.code, name: (await resolveName(ctx, cand.code)) || cand.code,
          score: s.score, signal: s.signal, maAlignment: s.maAlignment, macdStatus: s.macdStatus,
          adx: s.adx, resistance: s.resistance, close: s.close,
        });
      } catch (e) {
        candidates.push({ code: cand.code, name: cand.name || cand.code });
        warns.push(`候选 ${cand.code} 分析失败: ${e.message}`);
      }
    }
  }
  const suggestions = generateSuggestions({ snaps: statSnaps, candidates }, { minN, calendars });
  const storedSugs = ctx.store.quant.replacePoolSuggestions(runDate, suggestions.map(s => ({
    id: `${runDate}-${s.code}-${s.type}`,
    code: s.code, action: s.type, reason: s.reason, strength: s.strength,
    name: s.name || (ctx.store.watchlist.getName(s.code) || s.code),
  })));

  const rules = generateRules(stats, { minN });
  for (const r of rules) {
    try {
      ctx.store.quant.upsertLessonByKey({
        id: `rule:${r.key}`,
        category: '规则',
        text: r.text,
        status: 'active',
        meta: { key: r.key, strength: r.strength, sample: r.sample, date: runDate },
      });
    } catch (e) { warns.push(`规则写入失败: ${e.message}`); }
  }
  const ruleLessons = ctx.store.quant.listLessons().filter(l => l.category === '规则' && l.status !== 'deprecated');

  // 6. 持仓联动 + 破位计数
  const quoteMap = {};
  for (const p of ctx.store.portfolio.positionsList()) {
    const snap = snapshots.find(s => s.code === p.code);
    const v = valuations[p.code];
    const price = (snap && snap.close) || (v && v.price) || null;
    if (price != null) quoteMap[p.code] = { price };
  }
  const violations = trackStopViolations(ctx, quoteMap, runDate);
  const vMap = Object.fromEntries(violations.map(v => [v.code, v]));
  const holdings = [];
  const reminders = [];
  for (const pos of ctx.store.portfolio.positionsList()) {
    if (!(Number(pos.qty) > 0)) continue;
    const snap = snapshots.find(s => s.code === pos.code);
    const v = valuations[pos.code];
    const price = (snap && snap.close) || (v && v.price) || null;
    const stopPrice = pos.stopPrice != null ? Number(pos.stopPrice) : null;
    const vv = vMap[pos.code] || {};
    const stopBroken = !!(stopPrice != null && price != null && price <= stopPrice);
    const floatPct = price != null && pos.avgCost ? ((price - pos.avgCost) / pos.avgCost) * 100 : null;
    holdings.push({
      code: pos.code, name: (snap && snap.name) || pos.name || pos.code, qty: pos.qty, avgCost: pos.avgCost,
      price, floatPct, signal: snap ? snap.signal : null,
      support: snap ? snap.support : null, close: snap ? snap.close : null,
      stopPrice, stopBroken, dataDate: runDate,
      violationStreak: stopBroken ? (vv.streak != null ? vv.streak : 1) : 0,
    });
    if (stopBroken) reminders.push(`${pos.code} ${(snap && snap.name) || pos.name || pos.code}: 跌破固化止损 ${stopPrice}（现价 ${price}）——破位必走，连续违规 ${vv.streak != null ? vv.streak : 1} 天`);
    else if (vv.justRecovered) reminders.push(`${pos.code}: 回到固化止损 ${stopPrice} 上方，违规解除`);
    else if (snap && snap.signal === '看空') reminders.push(`${pos.code}: 信号转空，检查止损（现价 ${snap.close}）`);
    else if (snap && snap.support != null && snap.close != null && snap.close <= snap.support) reminders.push(`${pos.code}: 收盘跌破支撑 ${snap.support}，注意止损纪律`);
  }

  // 7. 安全池自动应用（auto）
  let autoApplied = [];
  if (opts.auto) {
    for (const s of storedSugs) {
      if (s.action !== 'add' || s.applied) continue;
      if (s.strength === 'weak') continue;
      if (ctx.store.portfolio.positionGet(s.code)) continue;
      const name = (s.name && s.name !== s.code) ? s.name : ((await resolveName(ctx, s.code)) || s.code);
      const ok = ctx.store.watchlist.add({ code: s.code, name, market: inferMarket(s.code) || '' });
      if (ok) {
        ctx.store.quant.markSuggestionApplied(s.id);
        autoApplied.push({ code: s.code, name, strength: s.strength, id: s.id });
      }
    }
  }

  if (autoApplied.length) notifyPoolChanged(ctx);
  return {
    date: runDate, marketEnv, direction: dirEnv, stocks: snapshots, stats,
    suggestions: storedSugs, rules: ruleLessons, filled, warnings: warns,
    holdings, reminders, autoApplied,
  };
}

async function dailyReview(ctx, opts = {}) {
  const sinceDays = Number(opts.sinceDays) || 90;
  const minN = Number(opts.minN) || 5;
  const since = bjDaysAgo(sinceDays, opts.now || Date.now());
  const code = opts.code || null;
  let snaps = loadLiveFlat(ctx, { since, code });
  const calendars = calendarsFromDb(ctx, [...new Set(snaps.map(s => s.code))]);
  let stats = computeStats(snaps, { minN, calendars });
  let source = 'live';
  let replaySamples = 0;
  if ((stats.overall.nDir3 || 0) < minN) {
    const replay = loadReplayFlat(ctx, { code });
    if (replay.length) {
      const rstats = computeStats(replay, { minN, calendars });
      if ((rstats.overall.nDir3 || 0) > (stats.overall.nDir3 || 0)) {
        stats = rstats; source = 'replay'; replaySamples = replay.length;
      }
    }
  }
  return {
    since, source, replaySamples, minN,
    liveCount: snaps.length,
    stats,
    snapshots: snaps.slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 500),
    rules: ctx.store.quant.listLessons().filter(l => l.category === '规则'),
    suggestions: ctx.store.quant.listPoolSuggestions(),
    bucketLabels: BUCKETS.map(b => ({ key: b.key, label: b.label, tier: b.tier })),
  };
}

async function dailyReplay(ctx, opts = {}) {
  let codes;
  if (opts.codes) {
    codes = parseCodes(opts.codes).map(c => c.code);
  } else if (opts.all || !opts.code) {
    codes = [...new Set([
      ...ctx.store.watchlist.list().map(w => w.code),
      ...ctx.store.portfolio.positionsList().filter(p => p.qty > 0).map(p => p.code),
    ])];
  } else {
    codes = [String(opts.code)];
  }
  if (!codes.length) throw new Error('回放池为空：请先添加自选股或指定 codes');
  const count = Math.max(120, Number(opts.count) || 250);
  const lookback = Math.max(30, Number(opts.lookback) || 60);
  const step = Math.max(1, Number(opts.step) || 3);
  const out = { generated: 0, codes: [], errors: [], samplesByCode: {} };
  for (const code of codes) {
    try {
      const market = inferMarket(code) || '';
      const bars = await loadKline(ctx, { code, market, period: 'day', count, adjust: 'forward', source: opts.source }, {
        maxAgeMs: ttlMsForPeriod(ctx.config, 'day'), refresh: !!opts.refresh, excludeForming: true,
      });
      if (bars.length < lookback + 5) throw new Error(`K线不足（${bars.length} 根）`);
      const name = ctx.store.watchlist.getName(code) || code;
      const snaps = buildReplaySnapshots({ code, name, bars, lookback, step });
      // 先清理该 code 旧回放样本
      const old = ctx.store.quant.listDailySnapshotsByCode(code, 'replay', 1000);
      for (const r of old) {
        try { ctx.store.db.prepare('DELETE FROM daily_snapshots WHERE trade_date=? AND code=? AND origin=?').run(r.tradeDate, code, 'replay'); } catch (e) { /* ignore */ }
      }
      for (const s of snaps) {
        const snap = { ...s };
        const outcome = snap.outcome || null;
        delete snap.outcome;
        ctx.store.quant.upsertDailySnapshot(snap.date, code, snap, 'replay');
        if (outcome) ctx.store.quant.setDailyOutcome(snap.date, code, outcome, 'replay');
        out.generated++;
      }
      out.codes.push(code);
      out.samplesByCode[code] = snaps.length;
    } catch (e) {
      out.errors.push({ code, error: e.message });
    }
  }
  return out;
}

function notifyPoolChanged(ctx) {
  if (ctx.watchService) {
    ctx.watchService.state.items = [];
    ctx.watchService.state.levels = {};
  }
  if (ctx.scheduler) {
    setTimeout(() => {
      try { ctx.scheduler.runNow('levels_refresh', 'event').catch(() => {}); } catch (e) { /* ignore */ }
      try { ctx.scheduler.runNow('quant_technical', 'event').catch(() => {}); } catch (e) { /* ignore */ }
    }, 300);
  }
}

function applySuggestion(ctx, id, opts = {}) {
  const sug = ctx.store.quant.getPoolSuggestion(id);
  if (!sug) throw new Error(`未找到池建议 ${id}`);
  if (sug.applied) return { suggestion: sug, applied: false, message: '该建议已应用' };
  if (!opts.yes) return { suggestion: sug, applied: false, requiresConfirm: true };
  let ok = false;
  let message = '';
  if (sug.action === 'add') {
    const existing = ctx.store.watchlist.get(sug.code);
    if (existing) { ok = false; message = '已在自选中'; }
    else {
      const name = ctx.store.watchlist.getName(sug.code) || sug.code;
      ok = ctx.store.watchlist.add({ code: sug.code, name, market: inferMarket(sug.code) || '' });
      message = ok ? '已加入自选' : '加入失败';
    }
  } else if (sug.action === 'remove') {
    ok = ctx.store.watchlist.remove(sug.code);
    message = ok ? '已从自选移除' : '不在自选中';
  } else if (sug.action === 'reduce') {
    ok = true;
    message = '减仓观望建议需人工确认执行（未自动交易）';
  }
  if (ok) {
    ctx.store.quant.markSuggestionApplied(sug.id);
    if (sug.action === 'add' || sug.action === 'remove') notifyPoolChanged(ctx);
  }
  return { suggestion: ctx.store.quant.getPoolSuggestion(sug.id), applied: ok, message };
}

module.exports = {
  dailyRun, dailyReview, dailyReplay, applySuggestion,
  resolveDailyPool, loadLiveFlat, loadReplayFlat, calendarsFromDb, backfillOutcomes,
  fetchDirectionEnv, stockDirTag, bjDaysAgo, flatFromRow,
};
