// tests/review-fixes.test.js — 审查修复回归用例
import { describe, it, expect } from 'vitest';
import { rsi, analyzeBars } from '../src/core/indicators';
import { scoreBars } from '../src/core/score';
import { computeOutcomes } from '../src/core/daily-review';
import { computeIntradayFeatures } from '../src/core/intraday';
import { formatKline } from '../src/core/quote-format';
import { createStore } from '../src/store';
import { createContext } from '../src/services/context';
import { createWatchService } from '../src/services/watch-service';

const quietLogger = { info() {}, warn() {}, error() {}, debug() {} };

function makeBars(n = 80, start = 0.8) {
  const out = [];
  let p = start;
  const d0 = Date.UTC(2026, 5, 1);
  for (let i = 0; i < n; i++) {
    const d = new Date(d0 + i * 86400000);
    const date = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    const o = Number(p.toFixed(3));
    const c = Number((p * (1 + Math.sin(i / 3) * 0.004 + 0.002)).toFixed(3));
    out.push({ date, open: o, high: Number((Math.max(o, c) * 1.003).toFixed(3)), low: Number((Math.min(o, c) * 0.997).toFixed(3)), close: c, volume: 100000 + i * 777, amount: 90000 });
    p *= 1.002;
  }
  out[out.length - 1].date = '2026-12-18';
  return out;
}

function makeCtx() {
  const store = createStore({ file: ':memory:' });
  const config = {
    dataSource: { strategy: 'bridge', timeoutMs: 100 }, cache: { ttlMinutes: { day: 10, week: 30 } },
    score: { weights: { trend: 0.25, momentum: 0.2, volume: 0.15, swing: 0.15, risk: 0.1, pattern: 0.15 } },
    account: { capital: 100000, riskPerTrade: 5000 }, realtime: {}, retention: {},
    bridge: { host: '127.0.0.1', port: 19429, token: 't' }, storage: {},
  };
  const eventBus = { emit() {}, on: () => () => {} };
  const ctx = createContext({ config, store, logger: quietLogger, eventBus });
  const state = { bars: makeBars(), quote: null, failQuotes: false };
  ctx.dataSource = () => ({
    quote: async ({ code }) => state.quote || { code, market: '20', name: 'ETF', price: 0.802, prevClose: 0.8, pct: 0.25, source: 'stub' },
    quotes: async items => {
      if (state.failQuotes) throw new Error('down');
      return items.map(it => state.quote || { code: it.code, market: it.market || '20', name: 'ETF', price: 0.802, prevClose: 0.8, open: 0.801, high: 0.805, low: 0.798, pct: 0.25, volume: 10000, amount: 800000, volumeRatio: 1, source: 'stub' });
    },
    kline: async (p) => {
      const arr = state.bars.slice(-(p.count || 250)).map(b => ({ ...b }));
      arr.source = 'stub'; arr.asOf = arr[arr.length - 1].date; arr.truncated = false;
      return arr;
    },
    trend: async () => [],
  });
  return { ctx, store, state };
}

describe('RSI Wilder 初始化', () => {
  it('首个 RSI 与标准 Wilder 手算一致（包含第 n 根涨跌）', () => {
    const closes = [10, 11, 10.5, 11.5, 12, 11.8, 12.5, 12.2, 12.8, 13.0, 13.5];
    const n = 6;
    let g = 0, l = 0;
    for (let i = 1; i <= n; i++) {
      const chg = closes[i] - closes[i - 1];
      g += Math.max(chg, 0); l += Math.max(-chg, 0);
    }
    const expected = 100 - 100 / (1 + (g / n) / (l / n));
    const r = rsi(closes, n);
    expect(r[n]).toBeCloseTo(expected, 8);
  });
});

describe('评分使用原始精度（不被 analyzeBars 的 2 位舍入截断）', () => {
  it('0.8 元 ETF：篡改 analysis 的舍入展示字段不影响评分（scoreBars 用 series 原值）', () => {
    const bars = makeBars();
    const a = analyzeBars(bars);
    const base = scoreBars(bars, { analysis: a, patterns: [] });
    const mutated = JSON.parse(JSON.stringify(a));
    mutated.ma.ma5 = 999; mutated.ma.ma10 = 1; mutated.ma.ma20 = 999; mutated.ma.ma60 = 1;
    mutated.macd.hist = 0; mutated.macd.dif = -999;
    const r = scoreBars(bars, { analysis: mutated, patterns: [] });
    expect(r.total).toBe(base.total);
    expect(r.factors.trend).toBe(base.factors.trend);
    expect(r.factors.momentum).toBe(base.factors.momentum);
  });
});

describe('复盘 outcome 口径', () => {
  it('无 K 线但有已存 outcome 时保留原值，不再按快照条数重算', () => {
    const snap = { date: '2026-12-01', code: '588170', close: 0.8, signal: '看多', outcome: { 3: { ret: 0.006, hit: true } }, windowMode: 'tradingDays' };
    const [row] = computeOutcomes([snap], {});
    expect(row.outcome).toEqual({ 3: { ret: 0.006, hit: true } });
    expect(row.windowMode).toBe('tradingDays');
  });
  it('池建议 replace 同日重跑不冲突且保留 applied 状态', () => {
    const { store } = makeCtx();
    const id = '2026-12-18-600519-add';
    store.quant.replacePoolSuggestions('2026-12-18', [{ id, code: '600519', action: 'add', reason: 'a', strength: 'normal' }]);
    store.quant.markSuggestionApplied(id);
    expect(() => store.quant.replacePoolSuggestions('2026-12-18', [{ id, code: '600519', action: 'add', reason: 'b', strength: 'strong' }])).not.toThrow();
    const sug = store.quant.getPoolSuggestion(id);
    expect(sug.applied).toBe(true);
    expect(sug.reason).toBe('b');
    store.close();
  });
});

describe('盘中涨速窗口', () => {
  it('5 秒内 2% 波动不会被当成 1m/3m/5m 涨速', () => {
    const now = Date.UTC(2026, 11, 18, 2, 0, 10); // 北京 10:00:10
    const f = computeIntradayFeatures({
      quote: { code: '588170', price: 102, prevClose: 100, pct: 2, high: 102, low: 99.5, amount: 100000, volume: 1000 },
      ticks: [{ ts: now - 5000, price: 100 }, { ts: now, price: 102 }],
      trend: [], nowMs: now,
    });
    expect(f.speed1m).toBeNull();
    expect(f.speed3m).toBeNull();
    expect(f.speed5m).toBeNull();
  });
});

describe('持仓台账一致性与精度', () => {
  it('已实现盈亏落库，清仓后总览仍保留', async () => {
    const { ctx, store } = makeCtx();
    const svc = require('../src/services/portfolio-service');
    await svc.addPosition(ctx, { code: '588170', qty: 1000, price: 0.802, stop: 0.75, date: '2026-12-18' });
    const s = await svc.sellPosition(ctx, { code: '588170', qty: 1000, price: 0.85, date: '2026-12-19' });
    expect(s.realized).toBeGreaterThan(0);
    expect(store.portfolio.positionGet('588170')).toBeNull();
    expect(store.portfolio.listTrades({ code: '588170' })[0].realized).toBeCloseTo(s.realized, 8);
    const list = await svc.listPositions(ctx, { capital: 100000 });
    expect(list.total.realizedPnl).toBeCloseTo(s.realized, 8);
    store.close();
  });
  it('非法数量/价格被拒绝；加仓保留市场与备注字段', async () => {
    const { ctx, store } = makeCtx();
    const svc = require('../src/services/portfolio-service');
    await expect(svc.addPosition(ctx, { code: '588170', qty: '100.9', price: 0.8, stop: 0.7 })).rejects.toThrow();
    await expect(svc.addPosition(ctx, { code: '588170', qty: 100, price: '0.8abc', stop: 0.7 })).rejects.toThrow();
    const r = await svc.addPosition(ctx, { code: '588170', qty: 100, price: 0.802, stop: 0.75, market: '20', note: '底仓', date: '2026-12-18' });
    expect(r.position.market).toBe('20');
    const r2 = await svc.addPosition(ctx, { code: '588170', qty: 100, price: 0.806, date: '2026-12-18' });
    expect(r2.position.market).toBe('20');
    expect(r2.position.stopPrice).toBe(0.75);
    expect(r2.position.note).toBe('底仓');
    store.close();
  });
});

describe('K 线时间与分钟周期', () => {
  it('formatKline 使用北京时间；分钟周期保留 HH:MM', () => {
    const ts = Date.UTC(2025, 1, 4, 16, 0, 0); // 北京 2025-02-05 00:00
    expect(formatKline([ts, 1, 2, 0.5, 1.5, 10, 15], 'day_1').date).toBe('2025-02-05');
    const ts2 = Date.UTC(2025, 1, 5, 2, 30, 0); // 北京 10:30
    expect(formatKline([ts2, 1, 2, 0.5, 1.5, 10, 15], 'min_60').date).toBe('2025-02-05 10:30');
  });
});

describe('实盘告警：启动补发去重与陈旧行情拒绝', () => {
  it('集合竞价启动补发破止损后，开盘首 tick 不再重复 emit stop', async () => {
    const { ctx, store, state } = makeCtx();
    ctx.store.watchlist.add({ code: '588170', name: 'ETF', market: '20' });
    ctx.store.portfolio.positionUpsert({ code: '588170', name: 'ETF', market: '20', qty: 100, avgCost: 0.8, stopPrice: 0.79 });
    const ws = createWatchService(ctx);
    await ws.refreshPool();
    await ws.buildLevels(ws.state.items);
    state.quote = { code: '588170', market: '20', price: 0.78, prevClose: 0.8, pct: -2.5, high: 0.8, low: 0.77, volume: 10000, amount: 800000, volumeRatio: 1, source: 'stub' };
    const auctionNow = Date.UTC(2026, 11, 18, 1, 20, 0); // 北京 09:20
    const p1 = await ws.runTick({ now: auctionNow, phase: 'auction' });
    expect(p1.alerts.some(a => a.kind === 'stop' && a.startup)).toBe(true);
    const amNow = Date.UTC(2026, 11, 18, 1, 30, 5); // 北京 09:30:05
    const p2 = await ws.runTick({ now: amNow, phase: 'am' });
    expect(p2.alerts.some(a => a.kind === 'stop')).toBe(false);
    store.close();
  });
  it('数据源失败时拒绝把陈旧缓存当作实时行情（抛错触发轮询退避）', async () => {
    const { ctx, store, state } = makeCtx();
    ctx.store.watchlist.add({ code: '588170', name: 'ETF', market: '20' });
    const ws = createWatchService(ctx);
    await ws.refreshPool();
    await ws.buildLevels(ws.state.items);
    const now = Date.UTC(2026, 11, 18, 2, 0, 0);
    await ws.runTick({ now, phase: 'am' });
    state.failQuotes = true;
    await expect(ws.runTick({ now: now + 5000, phase: 'am' })).rejects.toThrow(/实时行情|陈旧缓存/);
    store.close();
  });
});
