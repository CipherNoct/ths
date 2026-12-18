// src/server/ws-hub.js — 前端 WebSocket 实时推送（/ws）
const { WebSocketServer } = require('ws');
const { hostAllowed, originAllowed } = require('./security');

class WorkbenchWsHub {
  constructor({ server, ctx, authService, watchService, settingsService, scheduler, poller, heartbeatMs = 15000 }) {
    this.ctx = ctx;
    this.ws = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024, perMessageDeflate: false });
    this.clients = new Set();
    this.maxClients = 64;
    this.heartbeatMs = heartbeatMs;
    this.services = { watchService, settingsService, scheduler, poller, authService };

    server.on('upgrade', (req, socket, head) => {
      let url;
      try { url = new URL(req.url, `http://${req.headers.host || 'localhost'}`); }
      catch (e) { socket.destroy(); return; }
      if (url.pathname !== '/ws') { socket.destroy(); return; }
      if (!hostAllowed(req, this.ctx.config || {})) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      if (!originAllowed(req.headers.origin, req, this.ctx.config || {})) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      if (this.clients.size >= this.maxClients) {
        socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      if (authService && authService.required) {
        const token = authService.extractToken(req, url);
        if (!authService.verifyToken(token)) {
          socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }
      }
      this.ws.handleUpgrade(req, socket, head, ws => {
        this.ws.emit('connection', ws, req);
      });
    });

    this.ws.on('connection', ws => this._onConnection(ws));
    this._unsubs = [];
    this._subscribeEvents();
    this._hb = setInterval(() => this._heartbeat(), Math.max(5000, heartbeatMs));
    if (this._hb.unref) this._hb.unref();
  }

  _subscribeEvents() {
    const bus = this.ctx.eventBus;
    if (!bus) return;
    const add = (ev, fn) => this._unsubs.push(bus.on(ev, fn));
    add('quotes', p => this.broadcast({ type: 'quotes', ts: p.ts, data: p }, 'quotes'));
    add('alert', a => this.broadcast({ type: 'alert', alert: a }, 'alerts'));
    add('alert_ack', p => this.broadcast({ type: 'alert_ack', data: p }, 'alerts'));
    add('status', s => this.broadcast({ type: 'status', status: s }, 'status'));
    add('market', p => this.broadcast({ type: 'market', kind: p.kind, payload: p.payload }, 'market'));
    add('quant', p => this.broadcast({ type: 'quant', code: p.code, kind: p.kind, payload: p.payload }, 'quotes'));
    add('job', p => this.broadcast({ type: 'job', job: p }, 'jobs'));
  }

  _buildSnapshot() {
    const { watchService, settingsService, scheduler, poller } = this.services;
    const snap = watchService.getSnapshot();
    let market = {};
    try { market = this.ctx.store.quant.listMarketSnapshots(); } catch (e) { market = {}; }
    let settings = null;
    try { settings = settingsService.getEffective(); } catch (e) { settings = null; }
    return {
      type: 'snapshot',
      ts: Date.now(),
      data: {
        watch: snap,
        settings,
        jobs: scheduler ? scheduler.getJobs() : [],
        poller: poller ? poller.getStatus() : null,
        market,
      },
    };
  }

  _onConnection(ws) {
    ws.isAlive = true;
    ws.subscriptions = { quotes: true, alerts: true, market: true, jobs: true, status: true };
    this.clients.add(ws);
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('message', raw => {
      let msg;
      try { msg = JSON.parse(String(raw)); } catch (e) { return; }
      if (!msg || !msg.type) return;
      if (msg.type === 'ping') {
        this._send(ws, { type: 'pong', ts: Date.now() });
      } else if (msg.type === 'hello') {
        if (msg.subscriptions && typeof msg.subscriptions === 'object') ws.subscriptions = { ...ws.subscriptions, ...msg.subscriptions };
        try { this._send(ws, this._buildSnapshot()); } catch (e) { /* ignore */ }
      } else if (msg.type === 'refresh') {
        const now = Date.now();
        if (ws.lastSnapshotAt && now - ws.lastSnapshotAt < 500) return;
        try { this._send(ws, this._buildSnapshot()); } catch (e) { /* ignore */ }
      }
    });
    ws.on('close', () => this.clients.delete(ws));
    ws.on('error', () => this.clients.delete(ws));
    ws.lastSnapshotAt = Date.now();
    try { this._send(ws, this._buildSnapshot()); } catch (e) { /* ignore */ }
  }

  _send(ws, obj) {
    if (ws.readyState !== 1) return;
    try { ws.send(JSON.stringify(obj, (k, v) => (typeof v === 'bigint' ? Number(v) : v))); } catch (e) { /* ignore */ }
  }

  broadcast(obj, key) {
    if (!this.clients.size) return;
    let text;
    try { text = JSON.stringify(obj, (k, v) => (typeof v === 'bigint' ? Number(v) : v)); }
    catch (e) { return; }
    for (const ws of this.clients) {
      if (ws.readyState !== 1) continue;
      if (key && ws.subscriptions && ws.subscriptions[key] === false) continue;
      try { ws.send(text); } catch (e) { /* ignore */ }
    }
  }

  _heartbeat() {
    for (const ws of this.clients) {
      if (ws.isAlive === false) {
        this.clients.delete(ws);
        try { ws.terminate(); } catch (e) { /* ignore */ }
        continue;
      }
      ws.isAlive = false;
      try { ws.ping(); } catch (e) { /* ignore */ }
    }
  }

  clientCount() { return this.clients.size; }

  close() {
    clearInterval(this._hb);
    for (const un of this._unsubs) { try { un(); } catch (e) { /* ignore */ } }
    for (const ws of this.clients) { try { ws.terminate(); } catch (e) { /* ignore */ } }
    this.clients.clear();
    try { this.ws.close(); } catch (e) { /* ignore */ }
  }
}

module.exports = { WorkbenchWsHub };
