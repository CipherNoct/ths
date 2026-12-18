// tests/store.test.js — SQLite store / repositories / legacy import
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createStore } from '../src/store';

let store;
beforeEach(() => { store = createStore({ file: ':memory:' }); });
afterEach(() => { try { store.close(); } catch (e) { /* ignore */ } });

describe('SQLite store 基础', () => {
  it('settings JSON 读写与合并', () => {
    store.settings.set('display', { theme: 'light' });
    expect(store.settings.get('display').theme).toBe('light');
    store.settings.setMany({ account: { capital: 100000 }, retention: { ticksDays: 7 } });
    expect(store.settings.get('account').capital).toBe(100000);
    expect(store.settings.get('missing', { a: 1 })).toEqual({ a: 1 });
  });

  it('自选股 CRUD 与分组/标签', () => {
    expect(store.watchlist.list()).toEqual([]);
    expect(store.watchlist.add({ code: '600519', name: '贵州茅台', market: '17', groupName: '白酒', tags: ['核心'] })).toBe(true);
    expect(store.watchlist.add({ code: '600519' })).toBe(false);
    const w = store.watchlist.get('600519');
    expect(w.name).toBe('贵州茅台');
    expect(w.groupName).toBe('白酒');
    expect(w.tags).toEqual(['核心']);
    expect(store.watchlist.update('600519', { groupName: '消费', enabled: false })).toBe(true);
    expect(store.watchlist.get('600519').enabled).toBe(false);
    expect(store.watchlist.remove('600519')).toBe(true);
    expect(store.watchlist.list()).toEqual([]);
  });

  it('名称缓存', () => {
    store.watchlist.setName('600519', '贵州茅台');
    expect(store.watchlist.getName('600519')).toBe('贵州茅台');
    expect(store.watchlist.allNames()['600519']).toBe('贵州茅台');
  });

  it('持仓与交易流水', () => {
    store.portfolio.positionUpsert({ code: '600519', name: '贵州茅台', qty: 100, avgCost: 1500, stopPrice: 1450, stopSource: '手动' });
    const p = store.portfolio.positionGet('600519');
    expect(p.qty).toBe(100);
    expect(p.stopPrice).toBe(1450);
    expect(p.stopSource).toBe('手动');
    store.portfolio.positionUpsert({ ...p, qty: 200 });
    expect(store.portfolio.positionsList().length).toBe(1);
    expect(store.portfolio.positionGet('600519').qty).toBe(200);
    store.portfolio.appendTrade({ code: '600519', name: '贵州茅台', action: 'buy', qty: 100, price: 1500, fee: 5, date: '2026-12-18' });
    expect(store.portfolio.countTrades()).toBe(1);
    expect(store.portfolio.listTrades({ code: '600519' })[0].action).toBe('buy');
    expect(store.portfolio.positionRemove('600519')).toBe(true);
    expect(store.portfolio.listTrades().length).toBe(1); // 流水保留
  });

  it('行情最新快照与 tick 时间序列', () => {
    store.quotes.upsertQuotes([
      { code: '600519', name: '贵州茅台', price: 1516.44, pct: 2.02, volume: 1000, source: 'direct', asOf: '2026-12-18 15:00' },
      { code: '000001', name: '平安银行', price: 11.7, pct: -0.68, source: 'direct' },
    ]);
    expect(store.quotes.getLatest('600519').price).toBe(1516.44);
    expect(store.quotes.listLatest().length).toBe(2);
    expect(store.quotes.listLatest(['000001'])[0].name).toBe('平安银行');
    store.quotes.insertTicks([
      { code: '600519', ts: 1000, tradeDate: '2026-12-18', price: 1516, pct: 2.0 },
      { code: '600519', ts: 6000, tradeDate: '2026-12-18', price: 1517, pct: 2.1 },
    ]);
    const ticks = store.quotes.getTicks('600519', { fromTs: 0 });
    expect(ticks.length).toBe(2);
    expect(ticks[1].price).toBe(1517);
    expect(store.quotes.purgeTicksBefore('2026-12-19')).toBe(2);
  });

  it('分时点存储与读取', () => {
    store.quotes.saveTrend('600519', '2026-12-18', [
      { time: '09:31', price: 1492, volume: 100, amount: 149200, avgPrice: 1490.5 },
      { time: '09:30', price: 1490, volume: 100, amount: 149000, avgPrice: 1490 },
    ]);
    const pts = store.quotes.getTrend('600519', '2026-12-18');
    expect(pts.length).toBe(2);
    expect(pts[0].time).toBe('09:30');
    expect(store.quotes.listTrendDates('600519')[0]).toBe('2026-12-18');
  });

  it('K 线缓存存取与新鲜度', () => {
    const bars = [
      { date: '2026-12-17', open: 1, high: 2, low: 0.5, close: 1.5, volume: 10, amount: 15 },
      { date: '2026-12-18', open: 1.5, high: 2, low: 1, close: 1.8, volume: 20, amount: 36 },
    ];
    store.klines.saveBars('600519', 'day', 'forward', bars, { source: 'direct', asOf: '2026-12-18' });
    expect(store.klines.getBars('600519', 'day', 'forward').length).toBe(2);
    expect(store.klines.getMeta('600519', 'day', 'forward').source).toBe('direct');
    expect(store.klines.isFresh('600519', 'day', 'forward', 60000)).toBe(true);
    // 覆盖更新
    store.klines.saveBars('600519', 'day', 'forward', bars.slice(1), { source: 'direct' });
    expect(store.klines.getBars('600519', 'day', 'forward').length).toBe(1);
  });

  it('告警入库/去重/冷却查询/确认/静默', () => {
    const now = Date.now();
    const a = store.alerts.insertAlert({ id: 'a1', ts: now, code: '600519', name: '贵州茅台', kind: 'stop', category: 'risk', level: 'critical', message: '跌破止损' });
    expect(a.id).toBe('a1');
    store.alerts.insertAlert({ id: 'a1', ts: now, code: '600519', kind: 'stop', level: 'critical' }); // 幂等
    store.alerts.insertAlert({ id: 'a2', ts: now + 1, code: '600519', kind: 'vol', level: 'info' });
    expect(store.alerts.count()).toBe(2);
    expect(store.alerts.recentAlerts({ sinceTs: now - 1000, code: '600519', kind: 'stop' }).length).toBe(1);
    expect(store.alerts.ack('a1').acked).toBe(true);
    expect(store.alerts.listAlerts({ acked: false }).length).toBe(1);
    expect(store.alerts.snooze('a2', now + 60000).snoozedUntil).toBe(now + 60000);
    expect(store.alerts.ackAll(store.alerts.getAlert('a2').tradeDate)).toBeGreaterThanOrEqual(0);
  });

  it('量化结果 latest 切换与历史', () => {
    store.quant.saveQuantResult({ code: '600519', kind: 'technical_summary', period: 'day', tradeDate: '2026-12-18', payload: { score: 60 }, barsHash: 'h1' });
    store.quant.saveQuantResult({ code: '600519', kind: 'technical_summary', period: 'day', tradeDate: '2026-12-18', payload: { score: 64 }, barsHash: 'h2' });
    const latest = store.quant.getLatestQuant('technical_summary', '600519', 'day');
    expect(latest.payload.score).toBe(64);
    expect(store.quant.getQuantHistory('technical_summary', '600519').length).toBe(2);
    expect(store.quant.listLatestQuant('technical_summary').length).toBe(1);
  });

  it('市场快照与每日快照/outcome/经验/建议', () => {
    store.quant.saveMarketSnapshot('market', { mood: '普涨强势' }, { tradeDate: '2026-12-18', ts: 1000 });
    expect(store.quant.getMarketSnapshot('market').payload.mood).toBe('普涨强势');
    store.quant.upsertDailySnapshot('2026-12-18', '600519', { code: '600519', date: '2026-12-18', score: 64, signal: '看多' });
    expect(store.quant.listDailySnapshotsByDate('2026-12-18', 'live').length).toBe(1);
    store.quant.setDailyOutcome('2026-12-18', '600519', { 3: { ret: 0.05, hit: true } });
    expect(store.quant.getDailySnapshot('2026-12-18', '600519').outcome[3].hit).toBe(true);
    const l = store.quant.addLesson({ category: '经验', text: '破止损先走' });
    expect(store.quant.listLessons().length).toBe(1);
    store.quant.updateLesson(l.id, { status: 'adopted' });
    expect(store.quant.getLesson(l.id).status).toBe('adopted');
    store.quant.replacePoolSuggestions('2026-12-18', [{ id: 's1', code: '600519', action: 'add', reason: 'test', strength: 'normal' }]);
    expect(store.quant.listPoolSuggestions('2026-12-18').length).toBe(1);
    expect(store.quant.markSuggestionApplied('s1').applied).toBe(true);
  });

  it('任务运行记录与 watch_state', () => {
    const r = store.jobs.startRun('test_job', { trigger: 'schedule' });
    expect(r.status).toBe('running');
    const done = store.jobs.finishRun(r.id, 'success', { meta: { n: 3 } });
    expect(done.status).toBe('success');
    expect(done.meta.n).toBe(3);
    expect(store.jobs.listRuns({ job: 'test_job' }).length).toBe(1);
    expect(store.jobs.lastSuccess('test_job').id).toBe(r.id);
    store.jobs.saveWatchState('2026-12-18', { prevState: { a: 1 } });
    expect(store.jobs.getWatchState().date).toBe('2026-12-18');
  });

  it('verify / stats / backup', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-store-'));
    const dest = path.join(tmp, 'backup.db');
    store.klines.saveBars('600519', 'day', 'forward', [{ date: '2026-12-18', open: 1, high: 2, low: 1, close: 2, volume: 1 }]);
    const v = store.verify();
    expect(v.ok).toBe(true);
    expect(v.counts.klineKeys).toBe(1);
    store.backup(dest);
    expect(fs.existsSync(dest)).toBe(true);
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  });
});

describe('legacy 数据导入（ths-cli data/）', () => {
  it('导入 state.json / trades.jsonl / 告警 / 快照 / lessons 且幂等', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-legacy-'));
    fs.mkdirSync(path.join(dir, 'ledger'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'realtime', 'alerts'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'daily', 'snapshots'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({
      watchlist: [{ code: '600519', name: '贵州茅台', market: '17' }],
      names: { '600519': '贵州茅台' },
      positions: [{ code: '600519', name: '贵州茅台', qty: 100, avgCost: 1500, stopPrice: 1450 }],
    }));
    fs.writeFileSync(path.join(dir, 'ledger', 'trades.jsonl'), JSON.stringify({ code: '600519', action: 'buy', qty: 100, price: 1500, fee: 5, date: '2026-12-01' }) + '\n');
    fs.writeFileSync(path.join(dir, 'realtime', 'alerts', '2026-12-18.jsonl'), JSON.stringify({ type: 'alert', id: 'old-1', ts: 1000, date: '2026-12-18', code: '600519', name: '贵州茅台', kind: 'stop', level: 'critical', message: '旧告警' }) + '\n');
    fs.writeFileSync(path.join(dir, 'daily', 'snapshots', '2026-12-17.json'), JSON.stringify({ marketEnv: { mood: '分化' }, stocks: { '600519': { code: '600519', date: '2026-12-17', score: 60, signal: '看多' } } }));
    fs.writeFileSync(path.join(dir, 'daily', 'lessons.json'), JSON.stringify({ lessons: [{ id: 'l1', category: '经验', text: '旧经验' }] }));
    const s = createStore({ file: ':memory:' });
    const r = s.importLegacyData({ dataDir: dir });
    expect(r.skipped).toBe(false);
    expect(r.imported.watchlist).toBe(1);
    expect(r.imported.positions).toBe(1);
    expect(r.imported.trades).toBe(1);
    expect(r.imported.alerts).toBe(1);
    expect(r.imported.snapshots).toBe(1);
    expect(r.imported.lessons).toBe(1);
    expect(s.watchlist.list()[0].nickname).toBeUndefined();
    expect(s.watchlist.get('600519').name).toBe('贵州茅台');
    expect(s.portfolio.positionGet('600519').stopPrice).toBe(1450);
    expect(s.alerts.getAlert('old-1').message).toBe('旧告警');
    expect(s.quant.getDailySnapshot('2026-12-17', '600519').snapshot.score).toBe(60);
    const r2 = s.importLegacyData({ dataDir: dir });
    expect(r2.skipped).toBe(true);
    s.close();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  });
});
