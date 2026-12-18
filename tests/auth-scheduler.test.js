// tests/auth-scheduler.test.js — 认证与调度器单元测试
import { describe, it, expect } from 'vitest';
import { createAuthService, isAuthRequired, isLoopbackHost } from '../src/services/auth-service';
import { createStore } from '../src/store';
import { Scheduler } from '../src/realtime/scheduler';
import { createContext } from '../src/services/context';

const quietLogger = { info() {}, warn() {}, error() {}, debug() {} };

describe('auth-service', () => {
  it('默认仅本机无认证', () => {
    const cfg = { server: { host: '127.0.0.1', lanEnabled: false, authToken: '' } };
    expect(isAuthRequired(cfg)).toBe(false);
    expect(isLoopbackHost('127.0.0.1')).toBe(true);
    expect(isLoopbackHost('localhost')).toBe(true);
    const auth = createAuthService(cfg, quietLogger);
    expect(auth.required).toBe(false);
    expect(auth.authenticateRequest({ headers: {} }, new URL('http://x/api/a'))).toBe(true);
  });

  it('开启局域网自动生成 Token 并校验 header/cookie/query', () => {
    const cfg = { server: { host: '0.0.0.0', lanEnabled: true, authToken: '' } };
    const auth = createAuthService(cfg, quietLogger);
    expect(auth.required).toBe(true);
    expect(auth.token.length).toBe(48);
    expect(auth.checkLogin(auth.token)).toBe(true);
    expect(auth.checkLogin('wrong')).toBe(false);
    expect(auth.authenticateRequest({ headers: { authorization: `Bearer ${auth.token}` } }, new URL('http://x/api/a'))).toBe(true);
    expect(auth.authenticateRequest({ headers: { cookie: `a=1; ths_wb_token=${auth.token}` } }, new URL('http://x/api/a'))).toBe(true);
    expect(auth.authenticateRequest({ headers: {} }, new URL(`http://x/api/a?token=${auth.token}`))).toBe(true);
    expect(auth.authenticateRequest({ headers: {} }, new URL('http://x/api/a'))).toBe(false);
    expect(auth.authenticateRequest({ headers: { authorization: 'Bearer bad' } }, new URL('http://x/api/a'))).toBe(false);
  });

  it('非回环 host 自动需要认证', () => {
    expect(isAuthRequired({ server: { host: '192.168.1.5', lanEnabled: false } })).toBe(true);
  });
});

describe('scheduler', () => {
  function makeSched() {
    const store = createStore({ file: ':memory:' });
    const config = { bridge: { host: '127.0.0.1', port: 19429, token: 'x' }, dataSource: { strategy: 'bridge' }, server: {} };
    const eventBus = { emit() {}, on: () => () => {} };
    const ctx = createContext({ config, store, logger: quietLogger, eventBus });
    return { ctx, store, sched: new Scheduler(ctx) };
  }
  it('runNow 执行并记录 job_runs', async () => {
    const { sched, store } = makeSched();
    let called = 0;
    sched.register({ name: 'j1', everyMs: 60000, handler: async () => { called++; return { ok: 1 }; } });
    const run = await sched.runNow('j1');
    expect(run.status).toBe('success');
    expect(run.meta).toEqual({ ok: 1 });
    expect(called).toBe(1);
    expect(store.jobs.listRuns({ job: 'j1' })[0].status).toBe('success');
  });
  it('单飞：运行中再次触发返回 skipped', async () => {
    const { sched } = makeSched();
    let release;
    let called = 0;
    sched.register({ name: 'slow', everyMs: 60000, handler: () => new Promise(r => { called++; release = () => r({ done: true }); }) });
    const p = sched.runNow('slow');
    const second = await sched.runNow('slow');
    expect(second.skipped).toBe(true);
    release();
    const first = await p;
    expect(first.status).toBe('success');
    expect(called).toBe(1);
  });
  it('失败任务记录 error 且不抛出', async () => {
    const { sched, store } = makeSched();
    sched.register({ name: 'bad', everyMs: 60000, handler: async () => { throw new Error('boom'); } });
    const r = await sched.runNow('bad');
    expect(r.status).toBe('error');
    expect(r.error).toBe('boom');
    expect(store.jobs.listRuns({ job: 'bad' })[0].status).toBe('error');
  });
  it('启停持久化到 settings', async () => {
    const { sched, store } = makeSched();
    sched.register({ name: 'tog', everyMs: 60000, handler: async () => ({}) });
    expect(sched.setEnabled('tog', false)).toBe(false);
    expect(store.settings.get('jobDisabled.tog')).toBe(true);
    await expect(sched.runNow('tog')).rejects.toThrow(/已停用/);
    expect(sched.setEnabled('tog', true)).toBe(true);
    const r = await sched.runNow('tog');
    expect(r.status).toBe('success');
  });
});
