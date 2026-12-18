// src/services/context.js — 服务上下文（配置/Store/Bridge/DataSource/日志/事件总线）
const { BridgeClient } = require('../datasource/bridge-client');
const { createDataSource, resolveStrategy } = require('../datasource');
const { SITE, escapeExpression } = require('../core/quote-format');

function createLogger(enabled = true) {
  const off = process.env.THS_LOG_SILENT === '1';
  const write = (level, args) => {
    if (!enabled || off) return;
    const line = `[${new Date().toISOString()}] ${level} ${args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}`;
    if (level === 'ERROR' || level === 'WARN') console.error(line);
    else console.log(line);
  };
  return {
    info: (...a) => write('INFO', a),
    warn: (...a) => write('WARN', a),
    error: (...a) => write('ERROR', a),
    debug: () => {},
  };
}

function createContext({ config, store, logger, eventBus = null, bridge = null } = {}) {
  const log = logger || createLogger();
  const br = bridge || new BridgeClient({
    host: config.bridge.host,
    port: config.bridge.port,
    token: config.bridge.token,
  });

  const audit = {
    logApiCall(endpoint, params, ms, status, summary) {
      try {
        store.jobs.logAudit({
          kind: 'api', name: endpoint, status, durationMs: ms,
          detail: { params, summary },
        });
      } catch (e) { /* 审计失败不阻塞 */ }
    },
    startOperation(name, detail) {
      try { store.jobs.logAudit({ kind: 'operation', name, status: 'running', detail }); } catch (e) { /* ignore */ }
    },
    endOperation(status, summary, detail) {
      try { store.jobs.logAudit({ kind: 'operation', name: detail && detail.name, status, detail: { summary, ...detail } }); } catch (e) { /* ignore */ }
    },
  };

  let lastActivity = Date.now();
  let lastError = null;

  async function bridgeCall(expression, awaitPromise = true) {
    try {
      const resp = await br.call({ site: SITE, expression, awaitPromise });
      if (resp && resp.ok) { lastActivity = Date.now(); return resp.value; }
      throw new Error((resp && resp.error) || 'Bridge Server 返回未知错误');
    } catch (e) {
      lastError = e.message;
      throw e;
    }
  }
  async function loggedCall(endpoint, params, expression) {
    const t0 = Date.now();
    try {
      const result = await bridgeCall(expression);
      audit.logApiCall(endpoint, params, Date.now() - t0, 'success', {});
      return result;
    } catch (e) {
      audit.logApiCall(endpoint, params, Date.now() - t0, 'error', { error: e.message });
      throw e;
    }
  }

  function dataSource(strategy) {
    const strat = resolveStrategy({ config }, strategy);
    return createDataSource({
      strategy: strat === 'auto' && !config.dataSource ? 'auto' : strat,
      bridgeCall,
      timeoutMs: config.dataSource && config.dataSource.timeoutMs,
      onApi: (endpoint, params, ms, status, summary) => audit.logApiCall(endpoint, params, ms, status, summary),
    });
  }

  const ctx = {
    config, store, logger: log, eventBus, bridge: br,
    bridgeCall, loggedCall, audit, dataSource,
    getLastActivity: () => lastActivity,
    getLastError: () => lastError,
    recordError: (msg) => { lastError = msg; },
  };
  return ctx;
}

module.exports = { createContext, createLogger };
