// tests/price-precision.test.js — ETF/基金/债券 3 位小数价格精度
import { describe, it, expect } from 'vitest';
import { priceDigits } from '../src/core/quote-format';
import { buildSummary } from '../src/core/summary';
import { createStore } from '../src/store';
import { createContext } from '../src/services/context';

function makeBars(n = 60, start = 0.8) {
  const out = [];
  let p = start;
  const d0 = Date.UTC(2026, 8, 1);
  for (let i = 0; i < n; i++) {
    const d = new Date(d0 + i * 86400000);
    const date = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    const o = Number(p.toFixed(3));
    const c = Number((p * 1.003).toFixed(3));
    out.push({ date, open: o, high: Number((Math.max(o, c) * 1.002).toFixed(3)), low: Number((Math.min(o, c) * 0.998).toFixed(3)), close: c, volume: 100000 + i * 1234, amount: 80000 });
    p *= 1.003;
  }
  return out;
}

function makeCtx() {
  const store = createStore({ file: ':memory:' });
  const config = {
    dataSource: { strategy: 'bridge', timeoutMs: 100 }, cache: { ttlMinutes: { day: 10 } },
    score: { weights: { trend: 0.25, momentum: 0.2, volume: 0.15, swing: 0.15, risk: 0.1, pattern: 0.15 } },
    account: { capital: 100000, riskPerTrade: 5000 }, realtime: {}, retention: {},
    bridge: { host: '127.0.0.1', port: 19429, token: 't' }, storage: {},
  };
  const eventBus = { emit() {}, on: () => () => {} };
  const ctx = createContext({ config, store, logger: { info() {}, warn() {}, error() {}, debug() {} }, eventBus });
  const bars = makeBars(60);
  ctx.dataSource = () => ({
    quote: async ({ code }) => ({ code, market: '20', name: '科创半导体ETF华夏', price: 0.802, prevClose: 0.8, open: 0.801, high: 0.805, low: 0.798, pct: 0.25, source: 'stub' }),
    quotes: async items => items.map(it => ({ code: it.code, market: it.market || '20', name: '科创半导体ETF华夏', price: 0.802, prevClose: 0.8, open: 0.801, high: 0.805, low: 0.798, pct: 0.25, source: 'stub' })),
    kline: async (p) => {
      const arr = bars.slice(-(p.count || 250)).map(b => ({ ...b }));
      arr.source = 'stub'; arr.asOf = arr[arr.length - 1].date; arr.truncated = false;
      return arr;
    },
    trend: async () => [],
  });
  store.watchlist.setName('588170', '科创半导体ETF华夏');
  return { ctx, store };
}

describe('priceDigits', () => {
  it('A 股 2 位，ETF/基金/债券/B 股 3 位', () => {
    expect(priceDigits('600519')).toBe(2);
    expect(priceDigits('000001')).toBe(2);
    expect(priceDigits('300750')).toBe(2);
    expect(priceDigits('830799')).toBe(2);
    expect(priceDigits('510300')).toBe(3);
    expect(priceDigits('588170')).toBe(3);
    expect(priceDigits('159516')).toBe(3);
    expect(priceDigits('161725')).toBe(3);
    expect(priceDigits('113050')).toBe(3);
    expect(priceDigits('123456')).toBe(3);
    expect(priceDigits('900901')).toBe(3);
    expect(priceDigits('200002')).toBe(3);
    expect(priceDigits('', '20')).toBe(3);
    expect(priceDigits('', '17')).toBe(2);
  });
});

describe('ETF 3 位小数价格链路', () => {
  it('summary 保留 3 位价格（close/support/resistance）', () => {
    const bars = makeBars(80);
    const s = buildSummary('588170', bars);
    expect(s.close).toBe(Number(bars[bars.length - 1].close.toFixed(3)));
    expect(s.close).not.toBe(Number(bars[bars.length - 1].close.toFixed(2)));
    if (s.support != null) expect(Number((s.support * 1000).toFixed(6)) % 1).toBe(0);
    // 个股仍为 2 位
    const s2 = buildSummary('600519', bars.map(b => ({ ...b, open: b.open * 1000, high: b.high * 1000, low: b.low * 1000, close: b.close * 1000 })));
    expect(String(s2.close).split('.')[1]?.length || 0).toBeLessThanOrEqual(2);
  });

  it('建仓/止损/持仓摘要保留 0.802 与 0.750 精度', async () => {
    const { ctx, store } = makeCtx();
    const svc = require('../src/services/portfolio-service');
    const r = await svc.addPosition(ctx, { code: '588170', qty: 1000, price: 0.802, stop: 0.75, date: '2026-12-18' });
    expect(r.position.avgCost).toBe(0.802);
    expect(r.position.stopPrice).toBe(0.75);
    const list = await svc.listPositions(ctx, { capital: 100000 });
    const p = list.positions[0];
    expect(p.avgCost).toBe(0.802);
    expect(p.price).toBe(0.802);
    expect(p.stop).toBe(0.75);
    expect(p.stopDistPct).toBeGreaterThan(0);
    // 加仓 0.806 → 均价保留 3 位
    const r2 = await svc.addPosition(ctx, { code: '588170', qty: 1000, price: 0.806, date: '2026-12-18' });
    expect(r2.position.avgCost).toBeCloseTo(0.804, 10);
    expect(r2.position.stopPrice).toBe(0.75);
    store.close();
  });

  it('报告持仓明细保留 3 位小数', async () => {
    const { ctx, store } = makeCtx();
    await require('../src/services/portfolio-service').addPosition(ctx, { code: '588170', qty: 1000, price: 0.802, stop: 0.75, date: '2026-12-18' });
    const md = await require('../src/services/report-service').exportReport(ctx, { type: 'portfolio', format: 'md', save: false });
    expect(md.content).toContain('0.802');
    expect(md.content).toContain('0.750');
    store.close();
  });
});
