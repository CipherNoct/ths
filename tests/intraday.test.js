// tests/intraday.test.js — 盘中分时特征 + 观察信号（纯函数）
import { describe, it, expect } from 'vitest';
import {
  computeIntradayFeatures, evaluateObserve, aggregate5m, elapsedTradingMinutes,
  DEFAULT_OBSERVE_RULES,
} from '../src/core/intraday';

const now = Date.UTC(2026, 11, 18, 2, 0, 0); // 北京 10:00
const rules = { ...DEFAULT_OBSERVE_RULES };

function mkTrend(base = 10, count = 40) {
  const pts = [];
  let amt = 0, vol = 0;
  for (let i = 0; i < count; i++) {
    const m = 9 * 60 + 30 + i * 5;
    const hh = String(Math.floor(m / 60)).padStart(2, '0');
    const mm = String(m % 60).padStart(2, '0');
    const price = base + i * 0.01;
    const v = 1000;
    const a = price * v;
    amt += a; vol += v;
    pts.push({ time: `${hh}:${mm}`, price, volume: v, amount: a, avgPrice: amt / vol });
  }
  return pts;
}

describe('elapsedTradingMinutes', () => {
  it('各时段分钟数（北京时间）', () => {
    expect(elapsedTradingMinutes(Date.UTC(2026, 11, 18, 1, 20))).toBe(0); // 北京 09:20 未开盘
  });
  it('开盘/午休/收盘边界', () => {
    const bj = (hh, mm) => Date.UTC(2026, 11, 18, hh - 8, mm); // 周五 2026-12-18
    expect(elapsedTradingMinutes(bj(9, 0))).toBe(0);
    expect(elapsedTradingMinutes(bj(9, 30))).toBe(0);
    expect(elapsedTradingMinutes(bj(10, 30))).toBe(60);
    expect(elapsedTradingMinutes(bj(11, 30))).toBe(120);
    expect(elapsedTradingMinutes(bj(12, 30))).toBe(120);
    expect(elapsedTradingMinutes(bj(14, 0))).toBe(180);
    expect(elapsedTradingMinutes(bj(15, 0))).toBe(240);
    expect(elapsedTradingMinutes(bj(16, 0))).toBe(240);
  });
});

describe('aggregate5m', () => {
  it('按 5 分钟桶聚合 OHLC 与量额', () => {
    const pts = [
      { time: '09:30', price: 10, volume: 100, amount: 1000 },
      { time: '09:31', price: 10.2, volume: 100, amount: 1020 },
      { time: '09:34', price: 9.8, volume: 50, amount: 490 },
      { time: '09:35', price: 10.5, volume: 200, amount: 2100 },
    ];
    const bars = aggregate5m(pts);
    expect(bars.length).toBe(2);
    expect(bars[0]).toMatchObject({ date: '09:30', open: 10, high: 10.2, low: 9.8, close: 9.8, volume: 250, amount: 2510 });
    expect(bars[1]).toMatchObject({ date: '09:35', open: 10.5, close: 10.5, volume: 200 });
  });
});

describe('computeIntradayFeatures', () => {
  it('VWAP、日内位置、相对强弱、成交额估算', () => {
    const trend = mkTrend(10, 20);
    const quote = { code: '600519', price: 10.3, prevClose: 10, pct: 3, high: 10.35, low: 9.95, amount: 300000, volume: 30000, volumeRatio: 1.5 };
    const ticks = [{ ts: now - 60000, price: 10.2 }, { ts: now, price: 10.3 }];
    const f = computeIntradayFeatures({ quote, ticks, trend, indexPct: 1, nowMs: now });
    expect(f.vwap).toBeCloseTo(trend[trend.length - 1].avgPrice, 4);
    expect(f.vwapDevPct).toBeGreaterThan(0);
    expect(f.dayPosPct).toBeCloseTo((10.3 - 9.95) / (10.35 - 9.95) * 100, 1);
    expect(f.relStrengthPct).toBe(2);
    expect(f.speed1m).toBeCloseTo((10.3 / 10.2 - 1) * 100, 3);
    expect(f.estAmount).toBeGreaterThan(quote.amount);
  });
  it('无分时用累计成交额/成交量求 VWAP；缺字段安全返回', () => {
    const quote = { code: '600519', price: 10, prevClose: 10, pct: 0, amount: 100000, volume: 10000 };
    const f = computeIntradayFeatures({ quote, nowMs: now });
    expect(f.vwap).toBe(10);
    expect(computeIntradayFeatures({ quote: { code: '1', price: null }, nowMs: now })).toBeNull();
  });
  it('分时点足够时计算 5 分钟指标', () => {
    const trend = mkTrend(10, 140);
    const f = computeIntradayFeatures({ quote: { code: '600519', price: 11, prevClose: 10, pct: 10 }, trend, nowMs: now });
    expect(f.macd5m).not.toBeNull();
    expect(f.macd5m.bars).toBeGreaterThanOrEqual(26);
    expect(f.ma5m).not.toBeNull();
  });
});

describe('evaluateObserve 边沿触发', () => {
  function feat(over = {}) {
    return {
      price: 10, prevClose: 10, pct: 0, vwap: 10, vwapDevPct: 0,
      speed1m: 0, speed3m: 0, speed5m: 0, dayHigh: 10.1, dayLow: 9.9, tickHigh: 10.1, tickLow: 9.9,
      dayPosPct: 50, volumeRatio: 1, relStrengthPct: 0, macd5m: null, ma5m: null,
      updatedAt: now, ...over,
    };
  }
  it('首次 tick 只建立基线，不产生信号', () => {
    const r1 = evaluateObserve({ features: feat({ price: 9.5, vwap: 10, speed5m: 3 }), prevState: null, rules });
    expect(r1.signals.length).toBe(0);
    expect(r1.state.initialized).toBe(true);
  });
  it('VWAP 上穿/下穿持滞', () => {
    let st = evaluateObserve({ features: feat({ price: 9.9, vwap: 10 }), prevState: null, rules }).state;
    let r = evaluateObserve({ features: feat({ price: 10.05, vwap: 10 }), prevState: st, rules });
    expect(r.signals.some(s => s.kind === 'observe-vwap-reclaim')).toBe(true);
    r = evaluateObserve({ features: feat({ price: 9.9, vwap: 10 }), prevState: r.state, rules });
    expect(r.signals.some(s => s.kind === 'observe-vwap-break')).toBe(true);
  });
  it('5分钟急拉边沿 + 迟滞', () => {
    let st = evaluateObserve({ features: feat({ speed5m: 0.5 }), prevState: null, rules }).state;
    let r = evaluateObserve({ features: feat({ speed5m: 2.5, price: 10.1 }), prevState: st, rules });
    expect(r.signals.some(s => s.kind === 'observe-fast-rise')).toBe(true);
    // 仍在迟滞带内不重复
    r = evaluateObserve({ features: feat({ speed5m: 1.3, price: 10.1 }), prevState: r.state, rules });
    expect(r.signals.some(s => s.kind === 'observe-fast-rise')).toBe(false);
    expect(r.state.fastRise).toBe(true);
    // 降到复位线以下后再急拉才再触发
    r = evaluateObserve({ features: feat({ speed5m: 0.5, price: 10.1 }), prevState: r.state, rules });
    expect(r.state.fastRise).toBe(false);
  });
  it('放量创日内新高仅在边沿触发', () => {
    let st = evaluateObserve({ features: feat({ price: 10.0, tickHigh: 10.1, volumeRatio: 1.5 }), prevState: null, rules }).state;
    let r = evaluateObserve({ features: feat({ price: 10.2, tickHigh: 10.2, volumeRatio: 1.5 }), prevState: st, rules });
    expect(r.signals.some(s => s.kind === 'observe-day-high-break')).toBe(true);
    r = evaluateObserve({ features: feat({ price: 10.25, tickHigh: 10.25, volumeRatio: 1.5 }), prevState: r.state, rules });
    expect(r.signals.some(s => s.kind === 'observe-day-high-break')).toBe(true);
    r = evaluateObserve({ features: feat({ price: 10.25, tickHigh: 10.25, volumeRatio: 1.5 }), prevState: r.state, rules });
    expect(r.signals.some(s => s.kind === 'observe-day-high-break')).toBe(false);
  });
  it('相对强弱与 5 分钟 MACD 穿越', () => {
    let st = evaluateObserve({ features: feat({ relStrengthPct: 0, macd5m: { hist: -0.1 } }), prevState: null, rules }).state;
    let r = evaluateObserve({ features: feat({ relStrengthPct: 3.5, macd5m: { hist: 0.1 } }), prevState: st, rules });
    expect(r.signals.some(s => s.kind === 'observe-rs-strong')).toBe(true);
    expect(r.signals.some(s => s.kind === 'observe-5m-golden')).toBe(true);
    r = evaluateObserve({ features: feat({ relStrengthPct: -3.5, macd5m: { hist: -0.2 } }), prevState: r.state, rules });
    expect(r.signals.some(s => s.kind === 'observe-rs-weak')).toBe(true);
    expect(r.signals.some(s => s.kind === 'observe-5m-dead')).toBe(true);
  });
  it('观察信号消息均以「观察 ·」开头（不是买卖指令）', () => {
    const st = evaluateObserve({ features: feat({ speed5m: 0.1, relStrengthPct: 0, macd5m: { hist: -1 } }), prevState: null, rules }).state;
    const r = evaluateObserve({ features: feat({ speed5m: 3, relStrengthPct: 4, macd5m: { hist: 1 } }), prevState: st, rules });
    expect(r.signals.length).toBeGreaterThan(0);
    for (const s of r.signals) {
      expect(s.category).toBe('observe');
      expect(s.level).toBe('observe');
      expect(s.message.startsWith('观察 ·')).toBe(true);
      expect(s.message).not.toMatch(/买入|卖出|清仓|加仓/);
    }
  });
});
