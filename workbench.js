#!/usr/bin/env node
// workbench.js — thsWorkbench 服务入口（单进程：HTTP/WS 网关 + 实时轮询 + 后台量化调度）
const path = require('path');
const fs = require('fs');
const { loadConfig, resolvePath } = require('./src/config');
const { createLogger } = require('./src/services/context');
const { createStore } = require('./src/store');
const { EventBus } = require('./src/realtime/event-bus');
const { createContext } = require('./src/services/context');
const { createWatchService } = require('./src/services/watch-service');
const { createAlertService } = require('./src/services/alert-service');
const { createSettingsService } = require('./src/services/settings-service');
const { createAuthService } = require('./src/services/auth-service');
const { Poller } = require('./src/realtime/poller');
const { Scheduler } = require('./src/realtime/scheduler');
const { registerJobs } = require('./src/realtime/jobs');
const { createHttpServer } = require('./src/server/http');
const { WorkbenchWsHub } = require('./src/server/ws-hub');

function startLogFile(config, logger) {
  try {
    const dir = resolvePath(config, (config.storage && config.storage.logsDir) || 'data/logs');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'workbench.log');
    const stream = fs.createWriteStream(file, { flags: 'a' });
    const origInfo = logger.info, origWarn = logger.warn, origError = logger.error;
    logger.info = (...a) => { origInfo(...a); try { stream.write(`${new Date().toISOString()} INFO ${a.join(' ')}\n`); } catch (e) { /* ignore */ } };
    logger.warn = (...a) => { origWarn(...a); try { stream.write(`${new Date().toISOString()} WARN ${a.join(' ')}\n`); } catch (e) { /* ignore */ } };
    logger.error = (...a) => { origError(...a); try { stream.write(`${new Date().toISOString()} ERROR ${a.join(' ')}\n`); } catch (e) { /* ignore */ } };
    return stream;
  } catch (e) { return null; }
}

function buildWorkbench(configPath) {
  const config = loadConfig(configPath ? { path: configPath } : {});
  const logger = createLogger();
  const logStream = startLogFile(config, logger);
  const dbFile = resolvePath(config, (config.storage && config.storage.dbFile) || 'data/workbench.db');
  const store = createStore({ file: dbFile, dataDir: path.join(config.__root, 'data'), config });
  const bus = new EventBus();
  const ctx = createContext({ config, store, logger, eventBus: bus });

  // 旧数据导入（幂等）
  try {
    const legacyDir = path.join(config.__root, 'data');
    const legacyCandidates = [
      path.join(legacyDir, 'state.json'), path.join(legacyDir, 'cache', 'ths.json'),
      path.join(legacyDir, 'ledger'), path.join(legacyDir, 'realtime'), path.join(legacyDir, 'daily'),
    ];
    if (legacyCandidates.some(f => fs.existsSync(f))) {
      const r = store.importLegacyData({ dataDir: legacyDir });
      if (!r.skipped) logger.info('旧数据导入完成', r.imported);
    }
  } catch (e) { logger.warn('旧数据导入失败', e.message); }

  // 规范化历史持仓止损价到品种最小价位（A股 0.01；ETF/基金/债券 0.001）
  try {
    const { roundPrice } = require('./src/services/portfolio-service');
    for (const p of store.portfolio.positionsList()) {
      if (p.stopPrice == null) continue;
      const rp = roundPrice(p.stopPrice, p.code, p.market);
      if (rp != null && rp !== Number(p.stopPrice)) store.portfolio.positionUpsert({ ...p, stopPrice: rp });
    }
  } catch (e) { /* 规范化失败不阻塞启动 */ }

  const watchService = createWatchService(ctx);
  const alertService = createAlertService(ctx);
  const settingsService = createSettingsService(ctx);
  const authService = createAuthService(config, logger);
  const poller = new Poller({
    ctx, watchService,
    intervalMs: (config.realtime && config.realtime.pollIntervalMs) || 5000,
  });
  const scheduler = new Scheduler(ctx);
  ctx.poller = poller;
  ctx.watchService = watchService;
  ctx.settingsService = settingsService;
  ctx.scheduler = scheduler;
  ctx.alerts = alertService;

  const services = { watchService, alertService, settingsService, authService, scheduler, poller };
  registerJobs(ctx, scheduler, watchService, poller);

  const server = createHttpServer({
    ctx,
    services,
    webDist: path.join(config.__root, 'web', 'dist'),
  });
  const wsHub = new WorkbenchWsHub({
    server, ctx, authService, watchService, settingsService, scheduler, poller,
    heartbeatMs: (config.server && config.server.wsHeartbeatMs) || 15000,
  });
  services.wsHub = wsHub;
  ctx.wsHub = wsHub;

  let started = false;
  async function start() {
    if (started) return server;
    started = true;
    const host = (config.server && config.server.host) || '127.0.0.1';
    const port = config.server && config.server.port != null ? Number(config.server.port) : 19500;
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        resolve();
      });
    });
    logger.info(`Workbench ready — http://${host}:${port} (Bridge ${config.bridge.host}:${config.bridge.port})`);
    if (authService.required) logger.info('局域网/非本机访问已启用 Token 认证');
    const noSched = process.env.THS_WORKBENCH_NO_SCHEDULER === '1';
    if (!noSched) {
      scheduler.start();
      poller.start();
    }
    // 预加载监控池（不阻塞启动）
    watchService.refreshPool().then(() => {
      if (watchService.state.items.length) {
        logger.info(`监控池已加载 ${watchService.state.items.length} 只（自选∪持仓）`);
        // 启动后补一次行情刷新（盘后也可用），让首屏“最近更新/来源”立即准确
        setTimeout(() => { try { poller.refreshNow(); } catch (e) { /* ignore */ } }, 600);
      }
    }).catch(e => logger.warn('监控池加载失败', e.message));
    return server;
  }

  async function stop() {
    poller.stop();
    scheduler.stop();
    try { wsHub.close(); } catch (e) { /* ignore */ }
    await new Promise(resolve => {
      try { server.close(() => resolve()); } catch (e) { resolve(); }
      setTimeout(resolve, 1000);
    });
    try { store.close(); } catch (e) { /* ignore */ }
    if (logStream) { try { logStream.end(); } catch (e) { /* ignore */ } }
  }

  return { config, ctx, store, logger, bus, services, watchService, alertService, settingsService, authService, poller, scheduler, server, wsHub, start, stop };
}

if (require.main === module) {
  let wb;
  try {
    wb = buildWorkbench();
  } catch (e) {
    console.error('[workbench] 启动失败:', e.message);
    process.exit(1);
  }
  wb.start().catch(e => {
    if (e && e.code === 'EADDRINUSE') {
      console.error(`[workbench] 端口 ${wb.config.server.port} 已被占用，请修改 config.json 的 server.port`);
    } else {
      console.error('[workbench] 启动失败:', e.message);
    }
    process.exit(1);
  });
  const shutdown = async () => {
    console.log('\n[workbench] Shutting down...');
    await wb.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('unhandledRejection', e => {
    console.error('[workbench] unhandledRejection:', e && e.message ? e.message : e);
  });
}

module.exports = { buildWorkbench };
