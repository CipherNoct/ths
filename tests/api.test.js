// tests/api.test.js — HTTP API + WebSocket 集成（临时配置/DB，禁用调度与外部网络）
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import WebSocket from 'ws';

let tmpDir, wb, base, wsUrl;

beforeAll(async () => {
  process.env.THS_WORKBENCH_NO_SCHEDULER = '1';
  process.env.THS_LOG_SILENT = '1';
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-api-'));
  const configPath = path.join(tmpDir, 'config.json');
  fs.writeFileSync(configPath, JSON.stringify({
    server: { host: '127.0.0.1', port: 0, lanEnabled: false, authToken: '', wsHeartbeatMs: 15000 },
    bridge: { host: '127.0.0.1', port: 19429, token: 'test-token', requestTimeout: 2000 },
    dataSource: { strategy: 'bridge', timeoutMs: 200, scanDelayMs: 0 },
    storage: {
      dbFile: path.join(tmpDir, 'test.db'),
      exportsDir: path.join(tmpDir, 'exports'),
      backupsDir: path.join(tmpDir, 'backups'),
      logsDir: path.join(tmpDir, 'logs'),
    },
  }));
  const { buildWorkbench } = require('../workbench.js');
  wb = buildWorkbench(configPath);
  // 隔离真实 Bridge：状态接口不得访问本机 19429
  wb.ctx.bridge = { health: async () => ({ ok: false, connections: 0, error: 'stub' }) };
  await wb.start();
  const port = wb.server.address().port;
  base = `http://127.0.0.1:${port}`;
  wsUrl = `ws://127.0.0.1:${port}/ws`;
});

afterAll(async () => {
  if (wb) await wb.stop();
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  delete process.env.THS_WORKBENCH_NO_SCHEDULER;
  delete process.env.THS_LOG_SILENT;
});

async function req(method, p, body) {
  const res = await fetch(base + p, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

describe('HTTP API 集成', () => {
  it('health / status', async () => {
    const h = await req('GET', '/api/health');
    expect(h.status).toBe(200);
    expect(h.json.ok).toBe(true);
    const s = await req('GET', '/api/status');
    expect(s.json.data.server).toBeTruthy();
    expect(s.json.data.clock).toBeTruthy();
    expect(s.json.data.authRequired).toBe(false);
    expect(Array.isArray(s.json.data.jobs)).toBe(true);
  });

  it('静态页面与 SPA fallback', async () => {
    const idx = await fetch(base + '/monitor');
    expect(idx.status).toBe(200);
    const text = await idx.text();
    expect(text).toContain('<div id="app">');
  });

  it('自选股 CRUD（带名称，避免外部解析）', async () => {
    const add = await req('POST', '/api/watchlist', { code: '600519', name: '贵州茅台', groupName: '白酒' });
    expect(add.status).toBe(200);
    expect(add.json.data.code).toBe('600519');
    expect(add.json.data.groupName).toBe('白酒');
    const dup = await req('POST', '/api/watchlist', { code: '600519', name: '贵州茅台', groupName: '白酒' });
    expect(dup.status).toBe(400);
    const bad = await req('POST', '/api/watchlist', { code: 'abc' });
    expect(bad.status).toBe(400);
    const list = await req('GET', '/api/watchlist');
    expect(list.json.data.length).toBe(1);
    const groups = await req('GET', '/api/watchlist/groups');
    expect(groups.json.data[0]).toMatchObject({ name: '白酒', count: 1 });
    const upd = await req('PATCH', '/api/watchlist/600519', { groupName: '消费' });
    expect(upd.json.data.groupName).toBe('消费');
    const del = await req('DELETE', '/api/watchlist/600519');
    expect(del.json.data.removed).toBe(true);
    const del2 = await req('DELETE', '/api/watchlist/600519');
    expect(del2.status).toBe(400);
  });

  it('settings GET/PATCH/reset 与校验错误', async () => {
    const g = await req('GET', '/api/settings');
    expect(g.json.data.realtime.pollIntervalMs).toBe(5000);
    const p = await req('PATCH', '/api/settings', { realtime: { pollIntervalMs: 7000 }, display: { density: 'comfortable' } });
    expect(p.json.data.realtime.pollIntervalMs).toBe(7000);
    expect(p.json.data.display.density).toBe('comfortable');
    const bad = await req('PATCH', '/api/settings', { realtime: { pollIntervalMs: 10 } });
    expect(bad.status).toBe(400);
    const r = await req('POST', '/api/settings/reset', { section: 'display' });
    expect(r.json.data.display.density).toBe('compact');
  });

  it('安全防线：跨站 Origin / 非 JSON Content-Type / 路径越界 / 非法设置分区', async () => {
    const evil = await fetch(base + '/api/watchlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ code: '600519', name: 'x' }),
    });
    expect(evil.status).toBe(403);
    const txt = await fetch(base + '/api/watchlist', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ code: '600519', name: 'x' }),
    });
    expect(txt.status).toBe(415);
    const backup = await req('POST', '/api/data/backup', { dest: '/tmp/evil.db' });
    expect(backup.status).toBe(400);
    const imp = await req('POST', '/api/data/import-legacy', { dataDir: '/etc' });
    expect(imp.status).toBe(400);
    const resetBad = await req('POST', '/api/settings/reset', { section: 'positions' });
    expect(resetBad.status).toBe(400);
  });

  it('未知路由 404 / 错误格式', async () => {
    const n = await req('GET', '/api/does-not-exist');
    expect(n.status).toBe(404);
    expect(n.json.ok).toBe(false);
    expect(n.json.error.code).toBe('NOT_FOUND');
  });

  it('告警列表/摘要/确认接口', async () => {
    const now = Date.now();
    const ctx = wb.ctx;
    const tradeDate = require('../src/services/alert-service').beijingDate(now);
    ctx.store.alerts.insertAlert({ id: 't1', ts: now, tradeDate, code: '600519', name: '贵州茅台', kind: 'stop', category: 'risk', level: 'critical', message: '跌破止损', payload: { price: 94 } });
    const list = await req('GET', '/api/alerts?limit=10');
    expect(list.json.data.items.find(a => a.id === 't1')).toBeTruthy();
    const sum = await req('GET', `/api/alerts/summary?date=${tradeDate}`);
    expect(sum.json.data.total).toBeGreaterThanOrEqual(1);
    const ack = await req('POST', '/api/alerts/t1/ack');
    expect(ack.json.data.acked).toBe(true);
    const missing = await req('POST', '/api/alerts/nope/ack');
    expect(missing.status).toBe(404);
  });

  it('持仓写入（显式止损，不触发外部 K 线）与交易流水', async () => {
    const add = await req('POST', '/api/positions', { code: '000002', name: '万科A', qty: 100, price: 10, stop: 9, date: '2026-12-18' });
    expect(add.status).toBe(200);
    expect(add.json.data.position.stopPrice).toBe(9);
    const trades = await req('GET', '/api/trades');
    expect(trades.json.data.length).toBe(1);
    expect(trades.json.data[0].action).toBe('buy');
    const trad = await req('POST', '/api/positions/sell', { code: '000002', qty: 100, price: 11, date: '2026-12-19' });
    expect(trad.json.data.closed).toBe(true);
    const bad = await req('POST', '/api/positions/trades', { action: 'buy', code: 'abc', qty: 100, price: 10 });
    expect(bad.status).toBe(400);
  });

  it('数据校验与任务列表', async () => {
    const v = await req('GET', '/api/data/verify');
    expect(v.json.data.ok).toBe(true);
    const j = await req('GET', '/api/jobs');
    expect(j.json.data.length).toBeGreaterThan(5);
    expect(j.json.data.some(x => x.name === 'daily_close')).toBe(true);
    const badJob = await req('POST', '/api/jobs/nope/run');
    expect(badJob.status).toBe(400);
    const dis = await req('PATCH', '/api/jobs/levels_refresh', { enabled: false });
    expect(dis.json.data.enabled).toBe(false);
  });

  it('日报/经验接口（本地）', async () => {
    const add = await req('POST', '/api/daily/lessons', { text: '破止损先走', category: '经验' });
    expect(add.status).toBe(200);
    const list = await req('GET', '/api/daily/lessons');
    expect(list.json.data.some(l => l.text === '破止损先走')).toBe(true);
    const bad = await req('POST', '/api/daily/lessons', { text: '' });
    expect(bad.status).toBe(400);
  });

  it('WebSocket 连接收到 snapshot 并响应 ping', async () => {
    const msg = await new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => { try { ws.terminate(); } catch (e) {} reject(new Error('ws timeout')); }, 4000);
      let snap = null;
      ws.on('open', () => ws.send(JSON.stringify({ type: 'ping' })));
      ws.on('message', raw => {
        const m = JSON.parse(String(raw));
        if (m.type === 'snapshot') snap = m;
        if (m.type === 'pong' && snap) {
          clearTimeout(timer);
          ws.close();
          resolve(snap);
        }
      });
      ws.on('error', err => { clearTimeout(timer); reject(err); });
    });
    expect(msg.data.watch).toBeTruthy();
    expect(Array.isArray(msg.data.watch.quotes)).toBe(true);
    expect(msg.data.settings).toBeTruthy();
    expect(Array.isArray(msg.data.jobs)).toBe(true);
  });
});
