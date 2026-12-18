// src/core/intraday.js — 盘中分时特征与观察信号（纯函数，可单测）
const { ema, macd, rsi, sma } = require('./indicators');
const { toBeijingClock } = require('./trading-hours');

const num = v => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** 已交易分钟数（9:30-11:30 + 13:00-15:00，共 240） */
function elapsedTradingMinutes(nowMs) {
  const { minutes, wd } = toBeijingClock(nowMs);
  if (wd === 0 || wd === 6) return 240;
  const open1 = 9 * 60 + 30, close1 = 11 * 60 + 30, open2 = 13 * 60, close2 = 15 * 60;
  if (minutes <= open1) return 0;
  if (minutes <= close1) return minutes - open1;
  if (minutes <= open2) return 120;
  if (minutes <= close2) return 120 + (minutes - open2);
  return 240;
}

/** 分时点 → 5 分钟 K 线（按 5 分钟桶聚合） */
function aggregate5m(points) {
  if (!Array.isArray(points) || !points.length) return [];
  const buckets = new Map();
  for (const p of points) {
    const price = num(p.price);
    if (price == null || price <= 0) continue;
    const t = String(p.time || '');
    const m = t.match(/^(\d{1,2}):(\d{2})$/);
    if (!m) continue;
    const total = Number(m[1]) * 60 + Number(m[2]);
    const bucketMin = Math.floor(total / 5) * 5;
    const hh = String(Math.floor(bucketMin / 60)).padStart(2, '0');
    const mm = String(bucketMin % 60).padStart(2, '0');
    const key = `${hh}:${mm}`;
    const vol = num(p.volume) || 0;
    const amt = num(p.amount) || 0;
    if (!buckets.has(key)) {
      buckets.set(key, { date: key, open: price, high: price, low: price, close: price, volume: vol, amount: amt });
    } else {
      const b = buckets.get(key);
      b.high = Math.max(b.high, price);
      b.low = Math.min(b.low, price);
      b.close = price;
      b.volume += vol;
      b.amount += amt;
    }
  }
  return [...buckets.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(e => e[1]);
}

function speedFrom(series, nowMs, windowMin) {
  // series: [{ts, price}] 升序
  if (!Array.isArray(series) || series.length < 2) return null;
  const last = series[series.length - 1];
  if (last.price == null || last.price <= 0) return null;
  const cutoff = nowMs - windowMin * 60 * 1000;
  let base = null;
  for (let i = series.length - 1; i >= 0; i--) {
    if (series[i].ts <= cutoff) { base = series[i]; break; }
  }
  // 没有覆盖到窗口起点的基准点时返回 null，避免把 5 秒波动当成 5 分钟涨速
  if (!base || base.price == null || base.price <= 0) return null;
  if (base.ts >= last.ts) return null;
  return ((last.price - base.price) / base.price) * 100;
}

/**
 * 计算盘中特征。
 * @param {object} p
 * @param {object} p.quote {code, price, pct, high, low, amount, volume, volumeRatio, prevClose}
 * @param {Array<{ts:number, price:number}>} [p.ticks] 当日 tick 序列（升序）
 * @param {Array<{time:string, price:number, volume:number, amount:number, avgPrice?:number}>} [p.trend]
 * @param {number} [p.indexPct] 参考指数涨跌幅
 * @param {number} [p.nowMs]
 * @returns {object}
 */
function computeIntradayFeatures({ quote, ticks = [], trend = [], indexPct = null, nowMs } = {}) {
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  const price = num(quote && quote.price);
  const prevClose = num(quote && quote.prevClose);
  const pct = num(quote && quote.pct);
  if (price == null || price <= 0) return null;

  const high = num(quote.high);
  const low = num(quote.low);
  const dayHigh = high != null && high > 0 ? high : price;
  const dayLow = low != null && low > 0 ? low : price;
  const dayPosPct = dayHigh > dayLow ? ((price - dayLow) / (dayHigh - dayLow)) * 100 : 50;

  // VWAP：优先分时均价/最新点，否则累计成交额/成交量
  let vwap = null;
  if (Array.isArray(trend) && trend.length) {
    for (let i = trend.length - 1; i >= 0; i--) {
      if (trend[i] && trend[i].avgPrice != null && Number(trend[i].avgPrice) > 0) { vwap = Number(trend[i].avgPrice); break; }
    }
    if (vwap == null) {
      let amt = 0, vol = 0;
      for (const p of trend) {
        const a = num(p && p.amount), v = num(p && p.volume);
        if (a != null && a > 0) amt += a;
        if (v != null && v > 0) vol += v;
      }
      if (vol > 0) vwap = amt / vol;
    }
  }
  if (vwap == null) {
    const amt = num(quote.amount), vol = num(quote.volume);
    if (amt != null && amt > 0 && vol != null && vol > 0) vwap = amt / vol;
  }
  if (vwap == null && prevClose != null) vwap = prevClose;
  const vwapDevPct = vwap != null && vwap > 0 ? ((price - vwap) / vwap) * 100 : null;

  // tick 序列构造（无 ticks 时用 trend 点近似）
  let series = (ticks || []).filter(t => t && Number.isFinite(Number(t.price)) && Number(t.price) > 0)
    .map(t => ({ ts: Number(t.ts) || now, price: Number(t.price) })).sort((a, b) => a.ts - b.ts);
  if (!series.length && Array.isArray(trend) && trend.length) {
    const clk = toBeijingClock(now);
    const base = Date.UTC(clk.year, clk.month - 1, clk.day) - 8 * 3600 * 1000;
    series = trend.filter(p => p && num(p.price) > 0).map(p => {
      const [hh, mm] = String(p.time || '0:0').split(':').map(Number);
      return { ts: base + (hh * 60 + mm) * 60000, price: Number(p.price) };
    }).filter(x => Number.isFinite(x.ts));
  }
  const speed1m = speedFrom(series, now, 1);
  const speed3m = speedFrom(series, now, 3);
  const speed5m = speedFrom(series, now, 5);

  const elapsedMin = elapsedTradingMinutes(now);
  const amount = num(quote.amount);
  const estAmount = amount != null && elapsedMin > 0 ? amount * (240 / Math.max(1, elapsedMin)) : null;
  const relStrengthPct = pct != null && indexPct != null ? pct - indexPct : null;

  // 5 分钟指标
  let macd5m = null;
  const bars5 = aggregate5m(trend && trend.length ? trend : []);
  const closes5 = bars5.map(b => b.close).filter(v => v != null && Number.isFinite(v));
  if (closes5.length >= 26) {
    const m = macd(closes5, 12, 26, 9);
    const i = closes5.length - 1;
    macd5m = {
      dif: m.dif[i], dea: m.dea[i], hist: m.hist[i], prevHist: i > 0 ? m.hist[i - 1] : null,
      bars: closes5.length,
    };
  }
  let rsi5m = null;
  if (closes5.length >= 8) {
    const r = rsi(closes5, 6);
    rsi5m = r[closes5.length - 1];
  }
  let ma5m = null;
  if (closes5.length >= 20) {
    const a = sma(closes5, 5), b = sma(closes5, 10);
    ma5m = { ma5: a[a.length - 1], ma10: b[b.length - 1], prevMa5: a[a.length - 2], prevMa10: b[b.length - 2] };
  }
  // 日内 tick 统计（相对开盘前？此处用当日最低/最高）
  const tickHigh = series.length ? Math.max(...series.map(s => s.price)) : dayHigh;
  const tickLow = series.length ? Math.min(...series.map(s => s.price)) : dayLow;

  return {
    code: quote && quote.code,
    price, prevClose, pct,
    vwap, vwapDevPct,
    speed1m, speed3m, speed5m,
    dayHigh, dayLow, tickHigh: Math.max(dayHigh, tickHigh), tickLow: Math.min(dayLow, tickLow), dayPosPct,
    amount, estAmount, elapsedMin,
    volumeRatio: num(quote.volumeRatio), turnoverRate: num(quote.turnoverRate),
    relStrengthPct,
    macd5m, rsi5m, ma5m,
    updatedAt: now,
    isEstimate: true,
  };
}

const DEFAULT_OBSERVE_RULES = {
  fastRisePct5m: 2,
  fastDropPct5m: -2,
  rsStrongPct: 3,
  rsWeakPct: -3,
  vwapBandPct: 0.15,
  dayHighVolRatio: 1.2,
  cooldownSec: 600,
};

function fmt(v, d = 2) { return v == null || !Number.isFinite(v) ? '-' : Number(v).toFixed(d); }

/**
 * 评估观察信号（边沿触发，独立 category='observe'）。
 * @param {object} p { features, prevState, rules, quote }
 * @returns {{signals:Array, state:object}}
 */
function evaluateObserve({ features, prevState, rules, quote } = {}) {
  const R = { ...DEFAULT_OBSERVE_RULES, ...(rules || {}) };
  const prev = prevState || null;
  const signals = [];
  if (!features) return { signals, state: prev || {} };
  const state = {
    price: features.price,
    vwapAbove: null,
    fastRise: false,
    fastDrop: false,
    rsStrong: false,
    rsWeak: false,
    runHigh: features.price,
    macdBull: null,
    initialized: true,
    updatedAt: features.updatedAt || Date.now(),
  };

  const push = (kind, message, payload) => signals.push({ kind, category: 'observe', level: 'observe', message: `观察 · ${message}`, payload });

  const hasPrev = !!(prev && prev.initialized);
  const price = features.price;

  // 1. VWAP 穿越
  const band = R.vwapBandPct / 100;
  let vwapAbove;
  if (prev && prev.vwapAbove != null) {
    if (prev.vwapAbove && price < features.vwap * (1 - band)) vwapAbove = false;
    else if (!prev.vwapAbove && price > features.vwap * (1 + band)) vwapAbove = true;
    else vwapAbove = prev.vwapAbove;
  } else {
    vwapAbove = features.vwap != null ? price >= features.vwap : null;
  }
  state.vwapAbove = vwapAbove;
  if (hasPrev && prev.vwapAbove != null && vwapAbove != null && vwapAbove !== prev.vwapAbove) {
    if (vwapAbove) push('observe-vwap-reclaim', `站上分时均价 ${fmt(features.vwap)}（现价 ${fmt(price)}）`, { vwap: features.vwap, price });
    else push('observe-vwap-break', `跌破分时均价 ${fmt(features.vwap)}（现价 ${fmt(price)}）`, { vwap: features.vwap, price });
  }

  // 2. 5 分钟涨速（边沿 + 迟滞）
  const riseOn = (features.speed5m != null && features.speed5m >= R.fastRisePct5m)
    || (prev && prev.fastRise && features.speed5m != null && features.speed5m >= R.fastRisePct5m * 0.5);
  const dropOn = (features.speed5m != null && features.speed5m <= R.fastDropPct5m)
    || (prev && prev.fastDrop && features.speed5m != null && features.speed5m <= R.fastDropPct5m * 0.5);
  state.fastRise = !!riseOn;
  state.fastDrop = !!dropOn;
  if (hasPrev && riseOn && !(prev && prev.fastRise)) {
    push('observe-fast-rise', `5 分钟涨速 +${fmt(features.speed5m)}%（现价 ${fmt(price)}）`, { speed5m: features.speed5m });
  }
  if (hasPrev && dropOn && !(prev && prev.fastDrop)) {
    push('observe-fast-drop', `5 分钟跌速 ${fmt(features.speed5m)}%（现价 ${fmt(price)}）`, { speed5m: features.speed5m });
  }

  // 3. 日内新高（带量）
  const runHigh = prev && Number.isFinite(prev.runHigh) ? prev.runHigh : price;
  state.runHigh = Math.max(runHigh, features.tickHigh || price, price);
  const vr = features.volumeRatio != null ? features.volumeRatio : 0;
  if (hasPrev && price > runHigh * (1 + 0.0005) && (vr >= R.dayHighVolRatio || (features.speed3m != null && features.speed3m > 0.5))) {
    push('observe-day-high-break', `放量创日内新高 ${fmt(price)}（量比 ${fmt(vr)}）`, { price, runHigh, volumeRatio: vr });
  }

  // 4. 相对强弱（边沿 + 迟滞）
  let rsStrong = false, rsWeak = false;
  if (features.relStrengthPct != null) {
    if (prev && prev.rsStrong && features.relStrengthPct >= R.rsStrongPct * 0.75) rsStrong = true;
    else if (features.relStrengthPct >= R.rsStrongPct) rsStrong = true;
    if (prev && prev.rsWeak && features.relStrengthPct <= R.rsWeakPct * 0.75) rsWeak = true;
    else if (features.relStrengthPct <= R.rsWeakPct) rsWeak = true;
  }
  state.rsStrong = rsStrong;
  state.rsWeak = rsWeak;
  if (hasPrev && rsStrong && !(prev && prev.rsStrong)) {
    push('observe-rs-strong', `强于大盘 +${fmt(features.relStrengthPct)}%（个股 ${fmt(features.pct)}%）`, { relStrengthPct: features.relStrengthPct });
  }
  if (hasPrev && rsWeak && !(prev && prev.rsWeak)) {
    push('observe-rs-weak', `弱于大盘 ${fmt(features.relStrengthPct)}%（个股 ${fmt(features.pct)}%）`, { relStrengthPct: features.relStrengthPct });
  }

  // 5. 5 分钟 MACD 金叉/死叉
  let macdBull = null;
  if (features.macd5m && features.macd5m.hist != null) {
    macdBull = features.macd5m.hist > 0;
    if (hasPrev && prev.macdBull != null && macdBull !== prev.macdBull) {
      if (macdBull) push('observe-5m-golden', `5 分钟 MACD 金叉（现价 ${fmt(price)}）`, { hist: features.macd5m.hist });
      else push('observe-5m-dead', `5 分钟 MACD 死叉（现价 ${fmt(price)}）`, { hist: features.macd5m.hist });
    }
  }
  state.macdBull = macdBull;

  // 6. 5 分钟 MA 金叉
  if (features.ma5m && features.ma5m.ma5 != null && features.ma5m.ma10 != null) {
    const bull = features.ma5m.ma5 > features.ma5m.ma10;
    const prevBull = prev && prev.ma5mBull != null ? prev.ma5mBull : null;
    if (prevBull != null && bull !== prevBull) {
      if (bull) push('observe-5m-ma-golden', `5 分钟均线金叉（MA5 ${fmt(features.ma5m.ma5)} > MA10 ${fmt(features.ma5m.ma10)}）`, features.ma5m);
      else push('observe-5m-ma-dead', `5 分钟均线死叉（MA5 ${fmt(features.ma5m.ma5)} < MA10 ${fmt(features.ma5m.ma10)}）`, features.ma5m);
    }
    state.ma5mBull = bull;
  } else {
    state.ma5mBull = prev && prev.ma5mBull != null ? prev.ma5mBull : null;
  }

  return { signals, state };
}

const OBSERVE_KIND_LABELS = {
  'observe-vwap-reclaim': '站上分时均价',
  'observe-vwap-break': '跌破分时均价',
  'observe-fast-rise': '5分钟急拉',
  'observe-fast-drop': '5分钟急跌',
  'observe-day-high-break': '放量创日内新高',
  'observe-rs-strong': '强于大盘',
  'observe-rs-weak': '弱于大盘',
  'observe-5m-golden': '5分钟MACD金叉',
  'observe-5m-dead': '5分钟MACD死叉',
  'observe-5m-ma-golden': '5分钟均线金叉',
  'observe-5m-ma-dead': '5分钟均线死叉',
};

module.exports = {
  computeIntradayFeatures, evaluateObserve, aggregate5m, elapsedTradingMinutes,
  DEFAULT_OBSERVE_RULES, OBSERVE_KIND_LABELS,
};
