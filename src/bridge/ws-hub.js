// lib/server/ws-hub.js — WebSocket Server 初始化 + 连接池 + 心跳

const { WebSocketServer } = require('ws');
const crypto = require('crypto');
const { WS_CLIENT_MSG, WS_SERVER_MSG, validateHello, validateResult } = require('../shared/protocol');

class WebSocketHub {
  /**
   * @param {object} options
   * @param {import('./registry').ConnectionRegistry} options.registry
   * @param {number} options.heartbeatInterval
   * @param {number} options.heartbeatTimeout
   * @param {number} options.heartbeatMaxFailures
   */
  constructor(options) {
    this.registry = options.registry;
    this.heartbeatInterval = options.heartbeatInterval || 30000;
    this.heartbeatTimeout = options.heartbeatTimeout || 10000;
    this.heartbeatMaxFailures = options.heartbeatMaxFailures || 3;
    this.token = options.token || '';

    /** @type {Map<string, { failures: number, timer: NodeJS.Timeout|null }>} */
    this._heartbeats = new Map();

    /** @type {WebSocketServer|null} */
    this._wss = null;

    /** @type {Map<string, Set<Function>>} */
    this._events = new Map();
  }

  /**
   * 将 WebSocket Server attach 到已有的 HTTP Server（共用端口）
   * @param {import('http').Server} httpServer
   */
  attach(httpServer) {
    const self = this;
    this._wss = new WebSocketServer({
      server: httpServer,
      maxPayload: 1024 * 1024,
      verifyClient: (info, done) => {
        try {
          const req = info.req;
          const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
          if (url.pathname !== '/ws') return done(false, 404, 'Not Found');
          const origin = req.headers.origin || '';
          if (origin) {
            const allowed = /^https?:\/\/(?:[a-z0-9-]+\.)*10jqka\.com\.cn(?::\d+)?$/i.test(origin)
              || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
            if (!allowed) return done(false, 403, 'Forbidden origin');
          }
          const auth = String(req.headers.authorization || '');
          const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : (url.searchParams.get('token') || '');
          if (!self.token) return done(false, 401, 'Unauthorized');
          const a = Buffer.from(token); const b = Buffer.from(self.token);
          let ok = a.length === b.length;
          if (ok) { try { ok = crypto.timingSafeEqual(a, b); } catch (e) { ok = false; } }
          if (!ok) return done(false, 401, 'Unauthorized');
          return done(true);
        } catch (e) { return done(false, 400, 'Bad Request'); }
      },
    });

    this._wss.on('connection', (ws) => {
      let connId = null;
      let site = null;

      // 等待第一条消息（必须是 hello）
      const helloTimeout = setTimeout(() => {
        console.error('[ws-hub] Connection did not send hello in time, closing');
        ws.close(4001, 'hello timeout');
      }, 10000);

      ws.on('message', (data) => {
        let msg;
        try {
          msg = JSON.parse(data.toString());
        } catch (e) {
          console.error('[ws-hub] Invalid JSON from client');
          return;
        }

        // 第一条消息必须是 hello
        if (!connId) {
          if (msg.type !== WS_CLIENT_MSG.HELLO) {
            console.error(`[ws-hub] First message must be hello, got "${msg.type}"`);
            ws.close(4002, 'hello required first');
            return;
          }
          clearTimeout(helloTimeout);

          const result = validateHello(msg);
          if (!result.valid) {
            console.error(`[ws-hub] Invalid hello: ${result.error}`);
            ws.close(4003, result.error);
            return;
          }

          site = result.data.site;
          const conn = this.registry.register(site, ws, result.data);
          connId = conn.id;

          // 启动心跳
          this._startHeartbeat(connId, ws);

          // 心跳响应
          return; // hello 不触发后续处理
        }

        // 后续消息处理
        switch (msg.type) {
          case WS_CLIENT_MSG.PONG:
            this._handlePong(connId);
            break;

          case WS_CLIENT_MSG.HELLO:
            // 重新握手（SPA 导航后 URL 变化）
            this.registry.updateMeta(connId, {
              url: msg.url,
              title: msg.title,
            });
            break;

          case WS_CLIENT_MSG.RESULT: {
            const vr = validateResult(msg);
            if (vr.valid) {
              this.registry.touch(connId);
              // result 由 router 的 pending 机制处理
              this.emit('result', msg);
            }
            break;
          }

          default:
            this.registry.touch(connId);
        }
      });

      ws.on('close', () => {
        if (connId) {
          this._stopHeartbeat(connId);
          this.registry.unregister(connId);
        } else {
          clearTimeout(helloTimeout);
        }
      });

      ws.on('error', (err) => {
        console.error(`[ws-hub] WebSocket error (${connId || 'unregistered'}): ${err.message}`);
      });
    });

    this._wss.on('error', (err) => {
      console.error(`[ws-hub] Server error: ${err.message}`);
    });

    console.error(`[ws-hub] Attached to HTTP server`);
  }

  /**
   * 向指定连接发送 eval 指令
   */
  sendEval(conn, msgId, expression, awaitPromise) {
    conn.ws.send(JSON.stringify({
      type: WS_SERVER_MSG.EVAL,
      id: msgId,
      expression,
      awaitPromise: awaitPromise !== false,
    }));
  }

  /**
   * 关闭 WebSocket Server
   */
  async stop() {
    // 向所有连接发送 bye
    for (const [, conns] of this.registry._map.entries()) {
      for (const c of conns) {
        try {
          c.ws.send(JSON.stringify({ type: WS_SERVER_MSG.BYE, reason: 'server_shutdown' }));
        } catch (e) { /* ignore */ }
      }
    }

    // 停止所有心跳并终止客户端，避免 stop 永久等待
    for (const [, hb] of this._heartbeats.entries()) {
      if (hb.timer) clearInterval(hb.timer);
    }
    this._heartbeats.clear();
    if (this._wss) {
      for (const c of this._wss.clients) { try { c.terminate(); } catch (e) { /* ignore */ } }
    }
    return new Promise((resolve) => {
      if (this._wss) {
        const t = setTimeout(resolve, 1500);
        this._wss.close(() => { clearTimeout(t); resolve(); });
      } else {
        resolve();
      }
    });
  }

  // ── 事件系统（简单实现） ──
  on(event, handler) {
    if (!this._events.has(event)) this._events.set(event, new Set());
    this._events.get(event).add(handler);
  }

  emit(event, data) {
    const handlers = this._events.get(event);
    if (handlers) {
      for (const h of handlers) h(data);
    }
  }

  // ── 心跳 ──
  _startHeartbeat(connId, ws) {
    const timer = setInterval(() => {
      if (ws.readyState !== 1) {
        this._stopHeartbeat(connId);
        return;
      }

      const hb = this._heartbeats.get(connId);
      if (hb && hb.failures >= this.heartbeatMaxFailures) {
        console.error(`[ws-hub] Heartbeat lost for ${connId.slice(0, 8)}, closing`);
        this._stopHeartbeat(connId);
        try { ws.terminate(); } catch (e) { /* */ }
        return;
      }

      try {
        ws.send(JSON.stringify({ type: WS_SERVER_MSG.PING }));
        if (hb) hb.failures += 1;
      } catch (e) {
        this._stopHeartbeat(connId);
      }
    }, this.heartbeatInterval);

    this._heartbeats.set(connId, { failures: 0, timer });
  }

  _stopHeartbeat(connId) {
    const hb = this._heartbeats.get(connId);
    if (hb) {
      if (hb.timer) clearInterval(hb.timer);
      this._heartbeats.delete(connId);
    }
  }

  _handlePong(connId) {
    const hb = this._heartbeats.get(connId);
    if (hb) {
      hb.failures = 0; // 重置失败计数
    }
    this.registry.touch(connId);
  }
}

module.exports = { WebSocketHub };
