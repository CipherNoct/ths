// src/services/watch-service.js — 实时监控核心（池/参照位/告警/观察信号/落库/推送）
const { inferMarket, isBoardIndex } = require('../core/quote-format');
const { detectSR } = require('../core/support-resistance');
const { evaluateTick, filterCooldown, DEFAULT_RULES } = require('../core/watch-engine');
const { computeIntradayFeatures, evaluateObserve, OBSERVE_KIND_LABELS, DEFAULT_OBSERVE_RULES } = require('../core/intraday');
const { toBeijingClock, marketPhase, latestExpectedTradingDate } = require('../core/trading-hours');
const { buildSummary } = require('../core/summary');
const { loadKline, ttlMsForPeriod } = require('./kline-service');
const { fetchQuotes } = require('./quote-service');
const { resolveName } = require('./search-service');
const { analyzeBars } = require('../core/indicators');
const { detectPatterns } = require('../core/patterns');
const { scoreBars } = require('../core/score');
const { calcStopTarget } = require('../core/position');

const STATUS_LABEL = {
  stop: '破止损', support: '破支撑', resistance: '触压力', chase: '追高',
  drop: '急跌', vol: '放量', limitUp: '封涨停', limitDown: '封跌停',
};

function activeDate(nowMs) {
  const c = toBeijingClock(nowMs);
  if (c.wd === 0 || c.wd === 6) return latestExpectedTradingDate(nowMs);
  if (c.minutes < 9 * 60 + 15) return latestExpectedTradingDate(nowMs);
  return c.dateStr;
}

function createWatchService(ctx) {
  const state = {
    date: activeDate(),
    prevState: {},
    startupDone: {},
    startupSuppress: {},
    observeState: {},
    tickNo: 0,
    lastTickAt: null,
    lastError: null,
    lastSource: null,
    phase: null,
    paused: false,
    items: [],
    levels: {},
    latestFeatures: {},
    spark: {},
    memTicks: {},
    trendCache: {},
    summaries: {},
    alertsToday: [],
    startupLoaded: false,
  };

  function resetIfNewDay(nowMs = Date.now()) {
    const d = activeDate(nowMs);
    if (d !== state.date) {
      state.date = d;
      state.prevState = {};
      state.startupDone = {};
      state.startupSuppress = {};
      state.observeState = {};
      state.tickNo = 0;
      state.latestFeatures = {};
      state.spark = {};
      state.memTicks = {};
      state.trendCache = {};
    }
  }

  function loadPersistedState() {
    if (state.startupLoaded) return;
    state.startupLoaded = true;
    const saved = ctx.store.jobs.getWatchState();
    if (saved && saved.date === state.date) {
      state.prevState = saved.prevState || {};
      state.startupDone = saved.startupDone || {};
      state.startupSuppress = saved.startupSuppress || {};
      state.observeState = saved.observeState || {};
      state.tickNo = saved.tickNo || 0;
      state.lastTickAt = saved.lastTickAt || null;
    }
    // 加载内存 tick 缓冲（最近 10 分钟，用于涨速）
    try {
      const fromTs = Date.now() - 10 * 60 * 1000;
      for (const code of Object.keys(state.prevState)) {
        const ticks = ctx.store.quotes.getTicks(code, { fromTs, limit: 300 });
        if (ticks.length) state.memTicks[code] = ticks.map(t => ({ ts: t.ts, price: t.price }));
      }
    } catch (e) { /* ignore */ }
  }

  function persistState() {
    try {
      ctx.store.jobs.saveWatchState(state.date, {
        prevState: state.prevState,
        startupDone: state.startupDone,
        startupSuppress: state.startupSuppress,
        observeState: state.observeState,
        tickNo: state.tickNo,
        lastTickAt: state.lastTickAt,
      });
    } catch (e) { ctx.logger.warn('watch_state 写入失败', e.message); }
  }

  /** 监控池 = 自选(启用) ∪ 持仓(qty>0) */
  function resolvePool() {
    const seen = new Set();
    const out = [];
    const posMap = new Map();
    for (const p of ctx.store.portfolio.positionsList()) {
      if (Number(p.qty) > 0) posMap.set(p.code, p);
    }
    for (const w of ctx.store.watchlist.list()) {
      if (!w.enabled || seen.has(w.code)) continue;
      seen.add(w.code);
      const p = posMap.get(w.code);
      const held = !!p;
      out.push({
        code: w.code, name: w.name || ctx.store.watchlist.getName(w.code) || w.code,
        market: w.market || inferMarket(w.code) || '', groupName: w.groupName || '默认',
        tags: held ? Array.from(new Set([...(w.tags || []), '持仓'])) : (w.tags || []), held,
      });
    }
    for (const p of ctx.store.portfolio.positionsList()) {
      if (!(Number(p.qty) > 0) || seen.has(p.code)) continue;
      seen.add(p.code);
      out.push({
        code: p.code, name: p.name || ctx.store.watchlist.getName(p.code) || p.code,
        market: p.market || inferMarket(p.code) || '', groupName: '持仓',
        tags: ['持仓'], held: true,
      });
    }
    return out;
  }

  async function refreshPool() {
    state.items = resolvePool();
    // 补名称（仅缺失时，避免每 tick 网络）；解析到后回填自选行
    for (const it of state.items) {
      if (!it.name || it.name === it.code) {
        const nm = await resolveName(ctx, it.code);
        if (nm && nm !== it.code) it.name = nm;
      }
      const w = ctx.store.watchlist.get(it.code);
      if (w && (!w.name || w.name === it.code) && it.name && it.name !== it.code) {
        try { ctx.store.watchlist.update(it.code, { name: it.name }); } catch (e) { /* ignore */ }
      }
    }
    return state.items;
  }

  /** 构建参照位（支撑/压力用剔除在途末根的日 K 110 根前复权；止损用持仓固化值） */
  async function buildLevels(items, opts = {}) {
    const list = items || state.items;
    const levels = {};
    for (const it of list) {
      const pos = ctx.store.portfolio.positionGet(it.code);
      const lvl = {
        code: it.code, name: it.name, market: it.market,
        isBoard: isBoardIndex(it.code),
        support: null, resistance: null,
        stop: pos && pos.stopPrice != null ? Number(pos.stopPrice) : null,
        stopSource: pos ? (pos.stopSource || null) : null,
        limitUp: null, limitDown: null,
        summary: null,
      };
      if (!lvl.isBoard) {
        try {
          const bars = await loadKline(ctx, {
            code: it.code, market: it.market || '17', period: 'day', count: 250, adjust: 'forward', source: opts.source,
          }, { maxAgeMs: ttlMsForPeriod(ctx.config, 'day'), excludeForming: true, refresh: !!opts.refresh });
          if (bars && bars.length >= 7) {
            const sr = detectSR(bars);
            lvl.support = sr.support.length ? Number(sr.support[0].price) : null;
            lvl.resistance = sr.resistance.length ? Number(sr.resistance[0].price) : null;
            if (bars.length >= 30) {
              try {
                const a = analyzeBars(bars);
                const patterns = detectPatterns(bars);
                const score = scoreBars(bars, { analysis: a, patterns, weights: (ctx.config.score && ctx.config.score.weights) || null });
                lvl.summary = buildSummary(it.code, bars, { analysis: a, patterns, score, sr });
                state.summaries[it.code] = { ...lvl.summary, name: it.name, closes30: bars.slice(-30).map(b => Number(b.close)).filter(v => Number.isFinite(v)), updatedAt: new Date().toISOString() };
              } catch (e) { /* summary 失败不影响告警 */ }
            }
          }
        } catch (e) {
          ctx.logger.warn(`参照位计算失败 ${it.code}: ${e.message}`);
        }
      }
      levels[it.code] = lvl;
      try {
        ctx.store.quant.saveQuantResult({
          code: it.code, kind: 'levels', period: 'day', tradeDate: activeDate(),
          payload: {
            code: it.code, name: it.name, market: it.market, isBoard: lvl.isBoard,
            support: lvl.support, resistance: lvl.resistance, stop: lvl.stop, stopSource: lvl.stopSource,
            limitUp: lvl.limitUp, limitDown: lvl.limitDown,
          },
        });
      } catch (e) { /* ignore */ }
    }
    state.levels = levels;
    return levels;
  }

  function loadSummariesFromDb() {
    try {
      for (const qr of ctx.store.quant.listLatestQuant('technical_summary')) {
        if (qr.code && qr.payload) state.summaries[qr.code] = qr.payload;
      }
    } catch (e) { /* ignore */ }
  }

  function getTrendCached(code, tradeDate) {
    const key = `${code}:${tradeDate}`;
    const hit = state.trendCache[key];
    if (hit && Date.now() - hit.fetchedAt < 60000) return hit.points;
    let pts = [];
    try { pts = ctx.store.quotes.getTrend(code, tradeDate); } catch (e) { pts = []; }
    state.trendCache[key] = { fetchedAt: Date.now(), points: pts };
    return pts;
  }

  function indexPct() {
    try {
      const ms = ctx.store.quant.getMarketSnapshot('market');
      if (!ms || !ms.payload || !ms.payload.indices) return null;
      const sh = ms.payload.indices.find(i => i.code === '1A0001');
      if (!sh) return null;
      if (sh.pct != null) return Number(sh.pct);
      if (sh.price != null && sh.prevClose) return ((sh.price / sh.prevClose) - 1) * 100;
    } catch (e) { /* ignore */ }
    return null;
  }

  function buildRows(items, qMap, levels, evalState, featuresMap, observeKindsByCode) {
    const rows = [];
    for (const it of items) {
      const q = qMap[it.code];
      const lvl = levels[it.code] || {};
      const s = (evalState || {})[it.code] || {};
      const cond = s.cond || {};
      const sum = state.summaries[it.code] || null;
      const price = q && q.price != null ? Number(q.price) : null;
      const pct = q && q.pct != null ? Number(q.pct) : null;
      const dist = ref => (ref != null && price != null && ref > 0 ? ((price - ref) / ref) * 100 : null);
      let status = '';
      let statusLabel = '';
      if (lvl.isBoard) { status = 'board'; statusLabel = '板块指数'; }
      else if (q && s.frozen) { status = 'frozen'; statusLabel = '停牌/无成交'; }
      else if (!q) { status = 'noquote'; statusLabel = '无行情'; }
      else if (cond.stop) { status = 'critical'; statusLabel = STATUS_LABEL.stop; }
      else if (cond.support) { status = 'critical'; statusLabel = STATUS_LABEL.support; }
      else if (cond.resistance) { status = 'warn'; statusLabel = STATUS_LABEL.resistance; }
      else if (cond.chase) { status = 'warn'; statusLabel = STATUS_LABEL.chase; }
      else if (cond.drop) { status = 'warn'; statusLabel = STATUS_LABEL.drop; }
      else if (cond.limitDown) { status = 'info'; statusLabel = STATUS_LABEL.limitDown; }
      else if (cond.limitUp) { status = 'info'; statusLabel = STATUS_LABEL.limitUp; }
      else if (cond.vol) { status = 'info'; statusLabel = STATUS_LABEL.vol; }
      else if (observeKindsByCode && observeKindsByCode[it.code]) { status = 'observe'; statusLabel = '观察'; }
      const stop = lvl.stop != null ? Number(lvl.stop) : null;
      const stopBroken = !!(price != null && stop != null && price <= stop);
      rows.push({
        code: it.code,
        name: it.name || (q && q.name) || it.code,
        market: it.market,
        groupName: it.groupName,
        tags: it.tags,
        held: !!it.held,
        isBoard: !!lvl.isBoard,
        price: price != null ? price : null,
        pct, change: q ? q.change : null,
        open: q ? q.open : null, high: q ? q.high : null, low: q ? q.low : null, prevClose: q ? q.prevClose : null,
        volume: q ? q.volume : null, amount: q ? q.amount : null,
        turnoverRate: q ? q.turnoverRate : null, volumeRatio: q ? q.volumeRatio : null,
        pe: q ? q.pe : null, pb: q ? q.pb : null, totalMv: q ? q.totalMv : null, floatMv: q ? q.floatMv : null,
        limitUp: q ? q.limitUp : null, limitDown: q ? q.limitDown : null,
        source: q ? q.source || null : null, asOf: q ? q.asOf || null : null,
        stale: !!(q && q.stale), noQuote: !q,
        support: lvl.support != null ? lvl.support : null,
        resistance: lvl.resistance != null ? lvl.resistance : null,
        stop,
        stopSource: lvl.stopSource || null,
        stopBroken,
        distSupPct: dist(lvl.support),
        distResPct: dist(lvl.resistance),
        distStopPct: stop != null && price != null && price > 0 ? ((price - stop) / price) * 100 : null,
        score: sum ? sum.score : null,
        signal: sum ? sum.signal : null,
        signalGrade: sum ? sum.signalGrade : null,
        signalLabel: sum ? sum.signalLabel : null,
        conflicts: sum ? sum.conflicts : [],
        patterns: sum ? sum.patterns : [],
        status,
        statusLabel,
        observeKinds: observeKindsByCode && observeKindsByCode[it.code] ? observeKindsByCode[it.code] : [],
        features: featuresMap && featuresMap[it.code] ? featuresMap[it.code] : null,
        spark: state.spark[it.code] && state.spark[it.code].length >= 2 ? state.spark[it.code].slice(-60) : ((sum && sum.closes30) || []),
        cond,
      });
    }
    return rows;
  }

  /**
   * 执行一次 tick：拉行情 → 评估硬风控 → 盘中特征/观察信号 → 落库 → 推送
   * @param {object} [opts] { rules, observeRules, now, phase, forcePersist }
   */
  async function runTick(opts = {}) {
    const now = opts.now || Date.now();
    resetIfNewDay(now);
    loadPersistedState();
    if (!state.items.length) await refreshPool();
    if (!Object.keys(state.levels).length && state.items.length) await buildLevels(state.items);
    loadSummariesFromDb();

    const clock = marketPhase(now);
    const phase = opts.phase || clock.phase;
    const rules = { ...DEFAULT_RULES, ...(opts.rules || {}) };
    const observeRules = { ...DEFAULT_OBSERVE_RULES, ...(opts.observeRules || {}) };
    const observeEnabled = opts.observeEnabled != null ? opts.observeEnabled : true;

    const items = state.items;
    const quotes = await fetchQuotes(ctx, items.map(it => ({ code: it.code, market: it.market })), { source: opts.source, allowStale: true });
    const allValid = (quotes || []).filter(q => q && q.price != null && Number(q.price) > 0);
    const freshQuotes = allValid.filter(q => !q.stale);
    if (!freshQuotes.length) throw new Error('未返回实时行情（数据源不可用或仅剩陈旧缓存）');
    const validQuotes = freshQuotes;
    const qMap = {};
    for (const it of items) qMap[it.code] = null;
    for (const q of allValid) qMap[String(q.code)] = q;
    const freshMap = {};
    for (const q of freshQuotes) freshMap[String(q.code)] = q;

    // 更新涨停/跌停参照位（来自行情）
    for (const code of Object.keys(levelsSafe())) {
      const q = qMap[code];
      if (q && state.levels[code] && !state.levels[code].isBoard) {
        if (q.limitUp != null) state.levels[code].limitUp = Number(q.limitUp);
        if (q.limitDown != null) state.levels[code].limitDown = Number(q.limitDown);
      }
    }

    const evaluated = evaluateTick({ quotes: validQuotes, levels: state.levels, rules, prevState: state.prevState, phase });

    // 告警冷却（优先读取设置中的 alertRules.cooldownSec）
    const cooldownSec = opts.cooldownSec != null ? opts.cooldownSec : (rules.cooldownSec != null ? rules.cooldownSec : 300);
    const cooldownMs = Math.max(0, Number(cooldownSec)) * 1000;
    const recent = ctx.store.alerts.recentAlerts({ sinceTs: now - Math.max(cooldownMs, 3600 * 1000) });
    // 启动补发抑制：启动时已处于某条件，只要该条件持续为真就不再重复触发（传感补发去重）；恢复后解除
    let alerts = filterCooldown(evaluated.alerts, recent, now, cooldownMs);
    alerts = alerts.filter(a => {
      const key = `${a.code}:${a.kind}`;
      const cond = (evaluated.state[a.code] && evaluated.state[a.code].cond) || {};
      if (state.startupSuppress[key]) {
        if (cond[a.kind]) return false;
        delete state.startupSuppress[key];
      }
      if (alertService.isSnoozed(a.code, a.kind, now)) return false;
      return true;
    });

    // 启动补发：每个 code 当日一次，仅对有实时行情的破位票
    {
      const startup = [];
      for (const code of Object.keys(state.levels)) {
        const lvl = state.levels[code];
        if (!lvl || lvl.isBoard || state.startupDone[code]) continue;
        const q = freshMap[code];
        if (!q || q.price == null || Number(q.price) <= 0) continue;
        state.startupDone[code] = true;
        const cond = (evaluated.state[code] && evaluated.state[code].cond) || {};
        if (!cond.stop && !cond.support) continue;
        for (const k of Object.keys(cond)) if (cond[k]) state.startupSuppress[`${code}:${k}`] = true;
        if (alertService.isSnoozed(code, cond.stop ? 'stop' : 'support', now)) continue;
        startup.push({
          code, name: lvl.name || code,
          kind: cond.stop ? 'stop' : 'support', category: 'risk', level: 'critical',
          message: `启动时已处于${cond.stop ? '破止损' : '破支撑'}状态（现价 ${q.price}）`,
          startup: true, ts: now,
        });
      }
      if (startup.length) alerts = startup.concat(alerts);
    }

    // 观察信号
    const observeSignals = [];
    const featuresMap = {};
    const observeKindsByCode = {};
    const idxPct = indexPct();
    let observeAlerts = [];
    if (observeEnabled && (phase === 'am' || phase === 'pm')) {
      for (const it of items) {
        const code = it.code;
        if (isBoardIndex(code)) continue;
        const q = freshMap[code];
        if (!q || q.price == null || Number(q.price) <= 0) continue;
        // 内存 tick 序列 + 当前 tick（涨速以当前报价为终点）
        const hist = state.memTicks[code] || [];
        const ticksNow = hist.length && hist[hist.length - 1].ts >= now
          ? hist
          : [...hist, { ts: now, price: Number(q.price) }];
        const trend = getTrendCached(code, state.date);
        const features = computeIntradayFeatures({
          quote: q, ticks: ticksNow, trend, indexPct: idxPct, nowMs: now,
        });
        if (features) {
          featuresMap[code] = features;
          state.latestFeatures[code] = features;
          const res = evaluateObserve({ features, prevState: state.observeState[code] || null, rules: observeRules, quote: q });
          state.observeState[code] = res.state;
          for (const sig of res.signals || []) {
            const s = { ...sig, code, name: it.name || code, ts: now, tradeDate: state.date };
            const cd = Math.max(0, Number(observeRules.cooldownSec)) * 1000;
            if (alertService.isSnoozed(code, sig.kind, now)) continue;
            if (alertService.isCoolingDown(code, sig.kind, cd, now)) continue;
            observeAlerts.push(s);
            observeSignals.push(s);
            if (!observeKindsByCode[code]) observeKindsByCode[code] = [];
            observeKindsByCode[code].push({ kind: sig.kind, label: OBSERVE_KIND_LABELS[sig.kind] || sig.kind, message: sig.message });
          }
        }
      }
    }

    // 写入告警（硬风控 + 观察）
    let emittedAlerts = [];
    for (const a of alerts) {
      const rec = alertService.createAlert({
        ...a, ts: a.ts || now, tradeDate: state.date, category: 'risk', payload: { phase, price: qMap[a.code] ? qMap[a.code].price : null },
      }, { tradeDate: state.date });
      emittedAlerts.push(rec);
    }
    for (const sig of observeAlerts) {
      const rec = alertService.createAlert({
        ...sig, category: 'observe', level: 'observe', message: sig.message, payload: sig.payload,
      }, { tradeDate: state.date });
      emittedAlerts.push(rec);
    }

    // tick 落库
    const tickRows = [];
    for (const it of items) {
      const q = freshMap[it.code];
      if (!q) continue;
      const price = Number(q.price);
      if (!(price > 0)) continue;
      tickRows.push({
        code: it.code, ts: now, tradeDate: state.date, price: q.price, pct: q.pct,
        volume: q.volume, amount: q.amount, volumeRatio: q.volumeRatio, turnoverRate: q.turnoverRate,
        high: q.high, low: q.low, source: q.source || null,
      });
      // 内存资产
      const hist = state.memTicks[it.code] || [];
      hist.push({ ts: now, price });
      const cutoff = now - 10 * 60 * 1000;
      state.memTicks[it.code] = hist.filter(t => t.ts >= cutoff).slice(-400);
      const sp = state.spark[it.code] || [];
      sp.push(price);
      state.spark[it.code] = sp.slice(-120);
    }
    try { ctx.store.quotes.insertTicks(tickRows); } catch (e) { ctx.logger.warn('tick 写入失败', e.message); }

    state.prevState = evaluated.state;
    state.tickNo += 1;
    state.lastTickAt = now;
    state.lastError = null;
    state.phase = phase;
    const src = freshQuotes.find(q => q.source) || null;
    state.lastSource = src ? src.source : null;
    persistState();

    const rows = buildRows(items, qMap, state.levels, evaluated.state, featuresMap, observeKindsByCode);
    const payload = {
      tick: state.tickNo,
      ts: now,
      tsIso: new Date(now).toISOString(),
      phase,
      inSession: clock.inSession,
      label: clock.label,
      date: state.date,
      source: state.lastSource,
      quotes: rows,
      alerts: emittedAlerts,
      observeSignals: observeSignals.map(s => ({ ...s, message: s.message })),
      alertsTodayCount: (state.alertsToday = state.alertsToday.concat(emittedAlerts)),
    };
    delete payload.alertsTodayCount;
    if (ctx.eventBus) {
      ctx.eventBus.emit('quotes', payload);
      for (const a of emittedAlerts) ctx.eventBus.emit('alert_emitted', a);
    }
    return payload;
  }

  function levelsSafe() { return state.levels || {}; }

  function getStatus() {
    const clock = marketPhase(Date.now());
    return {
      phase: clock.phase, inSession: clock.inSession, label: clock.label,
      date: state.date, paused: state.paused, tickNo: state.tickNo,
      lastTickAt: state.lastTickAt, lastError: state.lastError,
      lastSource: state.lastSource,
      poolSize: state.items.length, levelsCount: Object.keys(state.levels).length,
    };
  }

  function getSnapshot() {
    loadSummaryCache();
    const clock = marketPhase(Date.now());
    const items = state.items.length ? state.items : resolvePool();
    if (!state.items.length) state.items = items;
    // 由最新 DB 行情构建首屏（无行情则空行）
    const qMap = {};
    for (const q of ctx.store.quotes.listLatest(items.map(i => i.code))) qMap[q.code] = q;
    const rows = buildRows(items, qMap, state.levels, state.prevState, state.latestFeatures, null);
    const alerts = ctx.store.alerts.listAlerts({ date: state.date, limit: 200 });
    return {
      ts: Date.now(), phase: clock.phase, inSession: clock.inSession, label: clock.label,
      date: state.date, paused: state.paused,
      quotes: rows, alerts, status: getStatus(),
    };
  }

  function loadSummaryCache() {
    if (!Object.keys(state.summaries).length) loadSummariesFromDb();
  }

  function setPaused(v) { state.paused = !!v; if (ctx.eventBus) ctx.eventBus.emit('status', getStatus()); return state.paused; }
  function markError(msg) { state.lastError = msg; state.persistErrors = true; }
  function setTickNoExtra() {}

  const alertService = require('./alert-service').createAlertService(ctx);

  return {
    state, resolvePool, refreshPool, buildLevels, runTick, getStatus, getSnapshot,
    setPaused, loadPersistedState, loadSummariesFromDb, alertService,
    getFeatures: (code) => state.latestFeatures[String(code)] || null,
    getSummaries: () => state.summaries,
    getLevels: () => state.levels,
    activeDate,
  };
}

module.exports = { createWatchService, activeDate, STATUS_LABEL };
