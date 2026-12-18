// src/store/index.js — 统一组合 SQLite store 与各 repository
const fs = require('fs');
const path = require('path');
const { openDb } = require('./db');
const { createSettingsRepo } = require('./settings');
const { createWatchlistRepo } = require('./watchlist');
const { createPortfolioRepo } = require('./portfolio');
const { createQuotesRepo } = require('./quotes');
const { createKlinesRepo } = require('./klines');
const { createAlertsRepo } = require('./alerts');
const { createQuantRepo } = require('./quant');
const { createJobsRepo } = require('./jobs');
const { importLegacy } = require('./legacy-import');

function createStore({ file = ':memory:', dataDir = null, config = {} } = {}) {
  const db = openDb(file);
  const store = {
    file,
    db,
    settings: createSettingsRepo(db),
    watchlist: createWatchlistRepo(db),
    portfolio: createPortfolioRepo(db),
    quotes: createQuotesRepo(db),
    klines: createKlinesRepo(db),
    alerts: createAlertsRepo(db),
    quant: createQuantRepo(db),
    jobs: createJobsRepo(db),
  };

  store.backup = (dest) => {
    if (!dest) throw new Error('缺少备份目标路径');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    try { if (fs.existsSync(dest)) fs.unlinkSync(dest); } catch (e) { /* ignore */ }
    const escaped = dest.replace(/'/g, "''");
    db.exec(`VACUUM INTO '${escaped}'`);
    try { fs.chmodSync(dest, 0o600); } catch (e) { /* ignore */ }
    return dest;
  };

  store.verify = () => {
    const issues = [];
    let integrity = 'ok';
    try {
      const r = db.prepare('PRAGMA integrity_check').get();
      integrity = Object.values(r || {})[0] || 'ok';
      if (integrity !== 'ok') issues.push(`SQLite integrity_check: ${integrity}`);
    } catch (e) { issues.push(`integrity_check 失败: ${e.message}`); }
    const counts = {
      watchlist: store.watchlist.list().length,
      positions: store.portfolio.positionsList().length,
      trades: store.portfolio.countTrades(),
      quotes: store.quotes.listLatest().length,
      ticks: store.quotes.countTicks(),
      alerts: store.alerts.count(),
      ...store.klines.stats(),
      ...store.quant.stats(),
      ...store.jobs.stats(),
    };
    return { ok: issues.length === 0, integrity, counts, issues, checkedAt: new Date().toISOString() };
  };

  store.stats = () => ({
    watchlist: store.watchlist.list().length,
    positions: store.portfolio.positionsList().length,
    trades: store.portfolio.countTrades(),
    quotes: store.quotes.listLatest().length,
    ticks: store.quotes.countTicks(),
    alerts: store.alerts.count(),
    ...store.klines.stats(),
    ...store.quant.stats(),
    ...store.jobs.stats(),
  });

  store.importLegacyData = (opts = {}) => importLegacy(store, { dataDir, ...opts });

  store.close = () => {
    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } catch (e) { /* ignore */ }
    try { db.close(); } catch (e) { /* ignore */ }
  };

  if (config && config.retention) store.__config = config;
  return store;
}

module.exports = { createStore };
