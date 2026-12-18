#!/usr/bin/env node
// server.js — Bridge Server 入口

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { ConnectionRegistry } = require('./src/bridge/registry');
const { WebSocketHub } = require('./src/bridge/ws-hub');
const { Router } = require('./src/bridge/router');

// 加载配置（与 Workbench 共享 config.json；缺失时自动生成）
const { loadConfig } = require('./src/config');
const config = loadConfig();

// 初始化组件
const registry = new ConnectionRegistry();
const wsHub = new WebSocketHub({
  registry,
  port: config.bridge.port,
  host: config.bridge.host,
  heartbeatInterval: config.bridge.heartbeatInterval,
  heartbeatTimeout: config.bridge.heartbeatTimeout,
  heartbeatMaxFailures: config.bridge.heartbeatMaxFailures,
  token: config.bridge.token,
});
const router = new Router({
  registry,
  wsHub,
  requestTimeout: config.bridge.requestTimeout || 30000,
  token: config.bridge.token,
});

// 创建 HTTP Server
const httpServer = http.createServer((req, res) => {
  router.handle(req, res).catch((e) => {
    console.error('[server] request error:', e && e.message ? e.message : e);
    try { if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end('{"ok":false,"error":"Internal error"}'); } else res.end(); } catch (e2) { /* ignore */ }
  });
});

// 关键：Node 默认 keepAliveTimeout=5000ms，会掐断 /api/poll 长轮询（hold 25s）
// 的空闲 socket，导致浏览器 GM_xmlhttpRequest 连接被断 → 反复重连、命令挂起。
// 调高到覆盖长轮询时长（> 25s + 余量）。
httpServer.keepAliveTimeout = 31000;
httpServer.requestTimeout = 60000;

// 将 WebSocket attach 到 HTTP Server（共用端口）
wsHub.attach(httpServer);

// 启动监听
const bridgeHost = config.bridge.host;
const bridgePort = config.bridge.port;
httpServer.listen(bridgePort, bridgeHost, () => {
  console.error(`[server] Bridge Server ready — http://${bridgeHost}:${bridgePort}`);
  console.error(`[server] Health:  http://${bridgeHost}:${bridgePort}/api/health`);
  console.error(`[server] Status:  http://${bridgeHost}:${bridgePort}/api/status`);
  console.error(`[server] WebSocket: ws://${bridgeHost}:${bridgePort}/ws`);
  console.error('[server] Waiting for Tampermonkey scripts to connect...');
});

// 优雅退出
async function shutdown() {
  console.error('\n[server] Shutting down...');
  httpServer.close();
  await wsHub.stop();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('unhandledRejection', (e) => { console.error('[server] unhandledRejection:', e && e.message ? e.message : e); });
process.on('uncaughtException', (e) => { console.error('[server] uncaughtException:', e && e.message ? e.message : e); });
