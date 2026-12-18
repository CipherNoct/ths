// tests/services.test.js — 服务层集成（注入假数据源，不联网）
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createStore } from '../src/store';
import { createContext } from '../src/services/context';
import { createWatchService } from '../src/services/watch-service';
import { createAlertService } from '../src/services/alert-service';
import { createSettingsService } from '../src/services/settings-service';

const quietLogger = { info() {}, warn() {}, error() {}, debug() {} };

function makeBars(n = 140, start = 100) {
  const out = [];
  let p = start;
  const d0 = Date.UTC(2026, 5, 1);
  for (let i = 0; i < n; i++) {
    const d = new Date(d0 + i * 86400000);
    const date = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    out.push({ date, open: p, high: p * 1.01, low: p * 0.99, close: p * 1.002, volume: 10000 + i * 100, amount: (10000 + i * 100) * p });
    p *= 1.002;
  }
  // 确保末根日期固定为 2026-12-18（测试确定性）
  const last = out[out.length - 1];
  last.date = '2026-12-18';
  return out;
}

function makeCtx() {
  const store = createStore({ file: ':memory:' });
  const config = {
    dataSource: { strategy: 'bridge', timeoutMs: 100, maxConcurrency: 4, scanDelayMs: 0 },
    cache: { ttlMinutes: { day: 10, week: 30, month: 60, '60min': 1 } },
    score: { weights: { trend: 0.25, momentum: 0.2, volume: 0.15, swing: 0.15, risk: 0.1, pattern: 0.15 } },
    account: { capital: 100000, riskPerTrade: 5000 },
    realtime: { pollIntervalMs: 5000, alertRules: { chasePct: 7, dropPct: -5, volRatio: 3, cooldownSec: 300 }, observeEnabled: true, observeRules: {} },
    retention: { ticksDays: 30, trendDays: 60, alertsDays: 180, jobRunsDays: 30, auditDays: 30 },
    bridge: { host: '127.0.0.1', port: 19429, token: 'test' },
    storage: {},
  };
  const events = [];
  const eventBus = { emit: (t, p) => events.push({ t, p }), on: () => () => {} };
  const ctx = createContext({ config, store, logger: quietLogger, eventBus });
  let bars = makeBars();
  const state = {
    bars,
    quotes: {},
    klineCalls: 0,
    quoteCalls: 0,
    trend: [
      { time: '09:30', price: 100, volume: 1000, amount: 100000, avgPrice: 100 },
      { time: '09:31', price: 101, volume: 1000, amount: 101000, avgPrice: 100.5 },
    ],
    failKline: false,
  };
  function fakeDs() {
    return {
      quote: async ({ code }) => {
        state.quoteCalls++;
        return state.quotes[code] || { code, market: '17', name: '测试股', price: 100, prevClose: 99, open: 99.5, high: 101, low: 99, pct: 1.01, volume: 10000, amount: 1000000, source: 'stub', asOf: '2026-12-18 15:00' };
      },
      quotes: async items => {
        state.quoteCalls++;
        return items.map(it => state.quotes[it.code] || { code: it.code, market: it.market || '17', name: '测试股', price: 100, prevClose: 99, open: 99.5, high: 101, low: 99, pct: 1.01, volume: 10000, amount: 1000000, volumeRatio: 1.2, turnoverRate: 1.0, limitUp: 108.9, limitDown: 89.1, source: 'stub', asOf: '2026-12-18 15:00' });
      },
      kline: async (p) => {
        state.klineCalls++;
        if (state.failKline) throw new Error('stub kline down');
        const arr = state.bars.slice(-Math.max(p.count || 250, 1)).map(b => ({ ...b }));
        arr.source = 'stub';
        arr.asOf = arr[arr.length - 1]?.date || null;
        arr.truncated = false;
        return arr;
      },
      trend: async () => {
        const arr = state.trend.map(x => ({ ...x }));
        arr.source = 'stub';
        arr.asOf = '2026-12-18 09:31';
        return arr;
      },
    };
  }
  ctx.dataSource = fakeDs;
  ctx.store.watchlist.setName('600519', '贵州茅台');
  ctx.store.watchlist.setName('000001', '平安银行');
  return { ctx, store, config, state, events };
}

describe('kline-service', () => {
  it('拉取并写缓存；二次命中缓存；强制刷新重拉', async () => {
    const { ctx, state } = makeCtx();
    const ks = require('../src/services/kline-service');
    const b1 = await ks.loadKline(ctx, { code: '600519', market: '17', period: 'day', count: 60, adjust: 'forward' });
    expect(b1.length).toBe(60);
    expect(b1.source).toBe('stub');
    expect(state.klineCalls).toBe(1);
    const b2 = await ks.loadKline(ctx, { code: '600519', market: '17', period: 'day', count: 60, adjust: 'forward' });
    expect(b2.length).toBe(60);
    expect(state.klineCalls).toBe(1);
    await ks.loadKline(ctx, { code: '600519', market: '17', period: 'day', count: 60, adjust: 'forward' }, { refresh: true });
    expect(state.klineCalls).toBe(2);
  });

  it('剔除在途末根（盘中 < 15:05 且末根为当日）', async () => {
    const { ctx } = makeCtx();
    const ks = require('../src/services/kline-service');
    const now = Date.UTC(2026, 11, 18, 2, 0); // 北京 10:00
    const all = await ks.loadKline(ctx, { code: '600519', market: '17', period: 'day', count: 60, adjust: 'forward' });
    expect(ks.isFormingBarNow(all, now)).toBe(true);
    const closed = await ks.loadKline(ctx, { code: '600519', market: '17', period: 'day', count: 60, adjust: 'forward' }, { excludeForming: true, nowMs: now });
    expect(closed.length).toBe(59);
    expect(closed[closed.length - 1].date).not.toBe('2026-12-18');
  });

  it('数据源失败时返回陈旧缓存并标 stale；无缓存则抛错', async () => {
    const { ctx, state } = makeCtx();
    const ks = require('../src/services/kline-service');
    await ks.loadKline(ctx, { code: '600519', market: '17', period: 'day', count: 60 });
    state.failKline = true;
    const stale = await ks.loadKline(ctx, { code: '600519', market: '17', period: 'day', count: 60 }, { refresh: true });
    expect(stale.length).toBe(60);
    expect(stale.stale).toBe(true);
    await expect(ks.loadKline(ctx, { code: '000001', market: '33', period: 'day', count: 60 }, { refresh: true })).rejects.toThrow();
  });

  it('barsHash 对相同数据稳定、变价不同', () => {
    const ks = require('../src/services/kline-service');
    const bars = makeBars(10);
    expect(ks.barsHash(bars)).toBe(ks.barsHash(bars.map(b => ({ ...b }))));
    const mod = bars.map((b, i) => (i === 9 ? { ...b, close: b.close + 1 } : b));
    expect(ks.barsHash(bars)).not.toBe(ks.barsHash(mod));
  });
});

describe('quote-service', () => {
  it('批量行情落库 + 名称回填；单只行情；分时缓存与均价计算', async () => {
    const { ctx, state } = makeCtx();
    const qs = require('../src/services/quote-service');
    const rows = await qs.fetchQuotes(ctx, [{ code: '600519', market: '17' }, { code: '000001', market: '33' }]);
    expect(rows.length).toBe(2);
    expect(ctx.store.quotes.getLatest('600519').price).toBe(100);
    const single = await qs.fetchQuote(ctx, '600519');
    expect(single.name).toBe('测试股');
    const trend = await qs.fetchTrend(ctx, '600519', { market: '17' });
    expect(trend.points.length).toBe(2);
    expect(trend.points[0].avgPrice).toBe(100);
    const cached = await qs.fetchTrend(ctx, '600519', { market: '17' });
    expect(cached.cached).toBe(true);
    state.trend = [{ time: '09:30', price: 10, volume: 100, amount: 1000 }];
    const t2 = await qs.fetchTrend(ctx, '600519', { market: '17', refresh: true });
    expect(t2.points[0].avgPrice).toBe(10);
  });
});

describe('analysis-service', () => {
  it('analyzeCode 输出评分/信号/摘要并支持不取估值', async () => {
    const { ctx } = makeCtx();
    const svc = require('../src/services/analysis-service');
    const r = await svc.analyzeCode(ctx, '600519', { count: 120, withQuote: false });
    expect(r.code).toBe('600519');
    expect(r.name).toBe('贵州茅台');
    expect(r.summary.score).toBeGreaterThan(0);
    expect(r.summary.signalLabel).toBeTruthy();
    expect(r.analysis.signal.grade).toBeTruthy();
    expect(r.bars.length).toBe(120);
    expect(r.barsHash).toBeTruthy();
    const cmp = await svc.compareCodes(ctx, ['600519', '000001'], { count: 120 });
    expect(cmp.length).toBe(2);
    expect(cmp.every(x => !x.error)).toBe(true);
  });
});

describe('portfolio-service', () => {
  it('建仓固化止损、加仓保留止损、卖出 T+1 校验与盈亏', async () => {
    const { ctx, state } = makeCtx();
    state.quotes['600519'] = { code: '600519', name: '贵州茅台', market: '17', price: 100, prevClose: 99, pct: 1, source: 'stub' };
    const svc = require('../src/services/portfolio-service');
    const r = await svc.addPosition(ctx, { code: '600519', qty: 100, price: 100, date: '2026-12-18' });
    expect(r.position.qty).toBe(100);
    expect(r.position.stopPrice).toBeGreaterThan(0);
    expect(r.position.stopPrice).toBeLessThan(100);
    expect(r.position.stopSource).toBeTruthy();
    expect(r.fee).toBeGreaterThan(0);
    // 加仓不加 --stop：保留原止损
    const origStop = r.position.stopPrice;
    const r2 = await svc.addPosition(ctx, { code: '600519', qty: 100, price: 102, date: '2026-12-18' });
    expect(r2.position.qty).toBe(200);
    expect(r2.position.stopPrice).toBe(origStop);
    expect(r2.position.avgCost).toBeCloseTo(101, 6);
    // 当日买入不可卖（T+1）
    await expect(svc.sellPosition(ctx, { code: '600519', qty: 100, price: 105, date: '2026-12-18' })).rejects.toThrow(/T\+1/);
    // 次日可卖
    const s = await svc.sellPosition(ctx, { code: '600519', qty: 100, price: 105, date: '2026-12-19' });
    expect(s.realized).toBeGreaterThan(0);
    expect(s.remainingQty).toBe(100);
    expect(ctx.store.portfolio.listTrades({ code: '600519' }).length).toBe(3);
    // 改止损重置违规计数
    ctx.store.portfolio.positionUpsert({ ...ctx.store.portfolio.positionGet('600519'), violationStreak: 3 });
    const upd = svc.updateStop(ctx, '600519', 95);
    expect(upd.stopPrice).toBe(95);
    expect(upd.violationStreak).toBe(0);
  });

  it('listPositions 计算浮盈亏/破位/仓位占比/风险警告', async () => {
    const { ctx, state } = makeCtx();
    state.quotes['600519'] = { code: '600519', name: '贵州茅台', market: '17', price: 90, prevClose: 99, pct: -9, source: 'stub' };
    const svc = require('../src/services/portfolio-service');
    await svc.addPosition(ctx, { code: '600519', qty: 2000, price: 100, stop: 95, date: '2026-12-18' });
    const list = await svc.listPositions(ctx, { capital: 100000 });
    const p = list.positions[0];
    expect(p.stop).toBe(95);
    expect(p.stopBroken).toBe(true);
    expect(p.floatPnl).toBeLessThan(0);
    expect(p.positionPct).toBeCloseTo(180, 3); // 90*2000/100000
    expect(p.capWarning).toBeTruthy();
    expect(list.total.stopBrokenCount).toBe(1);
    const risk = await svc.getPositionRisk(ctx, '600519', { capital: 100000 });
    expect(risk.stopSolid).toBe(95);
    expect(risk.stopBroken).toBe(true);
  });

  it('trackStopViolations 按交易日幂等 + 恢复清零', () => {
    const { ctx } = makeCtx();
    const svc = require('../src/services/portfolio-service');
    ctx.store.portfolio.positionUpsert({ code: '600519', name: '贵州茅台', qty: 100, avgCost: 100, stopPrice: 95 });
    let v = svc.trackStopViolations(ctx, { '600519': { price: 94 } }, '2026-12-18');
    expect(v[0].broken).toBe(true);
    expect(v[0].streak).toBe(1);
    v = svc.trackStopViolations(ctx, { '600519': { price: 93 } }, '2026-12-18');
    expect(v[0].streak).toBe(1); // 同日不重复 +1
    v = svc.trackStopViolations(ctx, { '600519': { price: 93 } }, '2026-12-19');
    expect(v[0].streak).toBe(2);
    v = svc.trackStopViolations(ctx, { '600519': { price: 97 } }, '2026-12-20');
    expect(v[0].broken).toBe(false);
    expect(v[0].justRecovered).toBe(true);
    expect(ctx.store.portfolio.positionGet('600519').violationStreak).toBe(0);
  });
});

describe('backtest-service / scanner-service', () => {
  it('回测返回权益/交易并落库', async () => {
    const { ctx } = makeCtx();
    const r = await require('../src/services/backtest-service').run(ctx, { code: '600519', strategy: 'ma-cross', count: 120 });
    expect(r.bars).toBe(120);
    expect(Array.isArray(r.equity)).toBe(true);
    expect(r.equity.length).toBe(120);
    expect(ctx.store.quant.listBacktests({ code: '600519' }).length).toBe(1);
  });

  it('扫描（代码池）返回命中/未命中与原因；非法条件报错', async () => {
    const { ctx } = makeCtx();
    const svc = require('../src/services/scanner-service');
    const r = await svc.run(ctx, { codes: '600519,000001', criteria: ['score-gt'], scoreThreshold: 0, count: 120, delayMs: 0 });
    expect(r.poolCount).toBe(2);
    expect(r.passedCount).toBe(2);
    expect(r.results[0].criteria[0].label).toBe('评分≥N');
    await expect(svc.run(ctx, { codes: '600519', criteria: ['not-a-condition'] })).rejects.toThrow(/未知选股条件/);
  });
});

describe('daily-service（本地：回放/复盘/建议应用）', () => {
  it('历史回放生成 replay 样本；复盘统计可读取；池建议确认应用', async () => {
    const { ctx } = makeCtx();
    ctx.store.watchlist.add({ code: '600519', name: '贵州茅台', market: '17' });
    const daily = require('../src/services/daily-service');
    const rep = await daily.dailyReplay(ctx, { code: '600519', count: 120, lookback: 30, step: 10 });
    expect(rep.generated).toBeGreaterThan(0);
    expect(ctx.store.quant.listDailyDates('replay').length).toBeGreaterThan(0);
    const rv = await daily.dailyReview(ctx, { sinceDays: 90, minN: 2 });
    expect(rv.liveCount).toBe(0);
    expect(rv.source).toBe('replay');
    expect(rv.stats.overall.n3).toBeGreaterThan(0);
    ctx.store.quant.replacePoolSuggestions('2026-12-18', [{ id: 'sug1', code: '000001', action: 'add', reason: 'test', strength: 'normal' }]);
    const dry = daily.applySuggestion(ctx, 'sug1', { yes: false });
    expect(dry.requiresConfirm).toBe(true);
    expect(ctx.store.watchlist.get('000001')).toBeNull();
    const done = daily.applySuggestion(ctx, 'sug1', { yes: true });
    expect(done.applied).toBe(true);
    expect(ctx.store.watchlist.get('000001')).toBeTruthy();
  });
});

describe('report-service', () => {
  it('持仓/复盘/Markdown/HTML/JSON 导出（不写盘）', async () => {
    const { ctx, state } = makeCtx();
    state.quotes['600519'] = { code: '600519', name: '贵州茅台', market: '17', price: 101, prevClose: 99, pct: 2, source: 'stub' };
    await require('../src/services/portfolio-service').addPosition(ctx, { code: '600519', qty: 100, price: 100, stop: 95, date: '2026-12-18' });
    const rep = require('../src/services/report-service');
    const md = await rep.exportReport(ctx, { type: 'portfolio', format: 'md', save: false });
    expect(md.filename.endsWith('.md')).toBe(true);
    expect(md.content).toContain('持仓报告');
    expect(md.content).toContain('600519');
    const html = await rep.exportReport(ctx, { type: 'portfolio', format: 'html', save: false });
    expect(html.content).toContain('<!doctype html>');
    const json = await rep.exportReport(ctx, { type: 'portfolio', format: 'json', save: false });
    expect(() => JSON.parse(json.content)).not.toThrow();
  });
});

describe('watch-service + alert-service + settings-service', () => {
  it('启动补发 + 边沿破止损告警 + tick 落库 + 快照 + 确认', async () => {
    const { ctx, state } = makeCtx();
    ctx.store.watchlist.add({ code: '600519', name: '贵州茅台', market: '17' });
    ctx.store.portfolio.positionUpsert({ code: '600519', name: '贵州茅台', market: '17', qty: 100, avgCost: 100, stopPrice: 95 });
    const ws = createWatchService(ctx);
    await ws.refreshPool();
    await ws.buildLevels(ws.state.items);
    expect(ws.state.levels['600519'].stop).toBe(95);
    const amNow = Date.UTC(2026, 11, 18, 2, 0); // 北京 10:00

    // 第一 tick：价格 94 已在止损下方 → 启动补发一条 critical
    state.quotes['600519'] = { code: '600519', name: '贵州茅台', market: '17', price: 94, prevClose: 96, pct: -2.08, high: 96, low: 93.5, volume: 10000, amount: 940000, volumeRatio: 1.2, limitUp: 105.6, limitDown: 86.4, source: 'stub' };
    const p1 = await ws.runTick({ now: amNow, phase: 'am' });
    expect(p1.alerts.some(a => a.kind === 'stop' && a.startup)).toBe(true);
    expect(ctx.store.alerts.count()).toBeGreaterThan(0);
    expect(ctx.store.quotes.getTicks('600519', { fromTs: 0 }).length).toBe(1);

    // 另一只股票先在上方，后跌破 → 边沿 stop 触发
    ctx.store.watchlist.add({ code: '000001', name: '平安银行', market: '33' });
    ctx.store.portfolio.positionUpsert({ code: '000001', name: '平安银行', market: '33', qty: 100, avgCost: 100, stopPrice: 95 });
    ws.state.items = [];
    ws.state.levels = {};
    await ws.refreshPool();
    await ws.buildLevels(ws.state.items);
    state.quotes['000001'] = { code: '000001', name: '平安银行', market: '33', price: 100, prevClose: 99, pct: 1, high: 101, low: 99, volume: 10000, amount: 1000000, volumeRatio: 1, source: 'stub' };
    await ws.runTick({ now: amNow + 1000, phase: 'am' });
    state.quotes['000001'] = { ...state.quotes['000001'], price: 80, pct: -19 };
    const p2 = await ws.runTick({ now: amNow + 6000, phase: 'am' });
    const hit = p2.alerts.find(a => a.code === '000001');
    expect(hit).toBeTruthy();
    expect(['stop', 'support']).toContain(hit.kind);
    // 快照与确认
    const snap = ws.getSnapshot();
    expect(snap.quotes.length).toBeGreaterThanOrEqual(2);
    const alerts = ctx.store.alerts.listAlerts({ date: ws.state.date });
    expect(alerts.length).toBeGreaterThan(0);
    const svc = createAlertService(ctx);
    const acked = svc.ack(alerts[0].id);
    expect(acked.acked).toBe(true);
    expect(svc.summary(ws.state.date).total).toBeGreaterThan(0);
  });

  it('settings-service 校验与生效（含 poller 同步）', () => {
    const { ctx } = makeCtx();
    let synced = null;
    ctx.poller = { setIntervalMs: (v) => { synced = v; } };
    const svc = createSettingsService(ctx);
    const eff = svc.getEffective();
    expect(eff.realtime.pollIntervalMs).toBe(5000);
    expect(eff.account.capital).toBe(100000);
    const updated = svc.update({ realtime: { pollIntervalMs: 8000, alertRules: { chasePct: 8 } }, display: { theme: 'light' } });
    expect(updated.realtime.pollIntervalMs).toBe(8000);
    expect(updated.realtime.alertRules.chasePct).toBe(8);
    expect(updated.display.theme).toBe('light');
    expect(synced).toBe(8000);
    expect(() => svc.update({ realtime: { pollIntervalMs: 100 } })).toThrow();
    expect(() => svc.update({ display: { theme: 'neon' } })).toThrow();
    const reset = svc.reset('display');
    expect(reset.display.theme).toBe('dark');
  });
});
