// src/store/legacy-import.js — 导入旧 ths-cli data/ 数据（JSON/JSONL）
// 幂等：已导入的项跳过；不修改源文件。
const fs = require('fs');
const path = require('path');

function readJson(file, dflt = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return dflt; }
}
function readJsonl(file) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return []; }
  const out = [];
  for (const line of text.split('\n')) {
    const s = line.trim();
    if (!s) continue;
    try { out.push(JSON.parse(s)); } catch (e) { /* skip */ }
  }
  return out;
}

/**
 * @param {object} store createStore() 结果
 * @param {object} opts { dataDir, force }
 * @returns {{imported:object, skipped:boolean}}
 */
function importLegacy(store, opts = {}) {
  const dataDir = opts.dataDir;
  const report = { watchlist: 0, positions: 0, names: 0, trades: 0, alerts: 0, ticks: 0, snapshots: 0, lessons: 0 };
  if (!dataDir || !fs.existsSync(dataDir)) return { imported: report, skipped: true };
  if (!opts.force && store.settings.get('legacyImportDone')) return { imported: report, skipped: true };

  // state.json
  const stateFile = path.join(dataDir, 'state.json');
  const state = readJson(stateFile);
  if (state && typeof state === 'object') {
    for (const [code, name] of Object.entries(state.names || {})) {
      if (name && !store.watchlist.getName(code)) { store.watchlist.setName(code, name); report.names++; }
    }
    for (const w of state.watchlist || []) {
      if (w && w.code && store.watchlist.add({ ...w, groupName: w.groupName || '默认' })) report.watchlist++;
    }
    for (const p of state.positions || []) {
      if (p && p.code && !store.portfolio.positionGet(p.code)) {
        store.portfolio.positionUpsert(p); report.positions++;
      }
    }
  }

  // cache/ths.json legacy state fields
  const cacheFile = path.join(dataDir, 'cache', 'ths.json');
  const cache = readJson(cacheFile);
  if (cache && typeof cache === 'object') {
    if (Array.isArray(cache.watchlist)) {
      for (const w of cache.watchlist) if (w && w.code && store.watchlist.add(w)) report.watchlist++;
    }
    for (const [code, name] of Object.entries(cache.names || {})) {
      if (name && !store.watchlist.getName(code)) { store.watchlist.setName(code, name); report.names++; }
    }
    if (Array.isArray(cache.positions)) {
      for (const p of cache.positions) if (p && p.code && !store.portfolio.positionGet(p.code)) { store.portfolio.positionUpsert(p); report.positions++; }
    }
    // K 线缓存导入（可选：key 形如 code_period_adjust）
    for (const [key, entry] of Object.entries(cache.kline || {})) {
      if (!entry || !Array.isArray(entry.bars) || !entry.bars.length) continue;
      const parts = key.split('_');
      if (parts.length < 3) continue;
      const code = parts[0];
      const adjust = parts[parts.length - 1];
      const period = parts.slice(1, -1).join('_');
      if (!store.klines.getMeta(code, period, adjust)) {
        store.klines.saveBars(code, period, adjust, entry.bars, {
          fetchedAt: entry.fetchedAt, source: entry.source, asOf: entry.asOf, truncated: entry.truncated,
        });
      }
    }
  }

  // ledger/trades.jsonl
  const tradesFile = path.join(dataDir, 'ledger', 'trades.jsonl');
  const existingTrades = new Set(store.portfolio.listTrades().map(t => `${t.code}|${t.action}|${t.qty}|${t.price}|${t.date}|${t.createdAt}`));
  for (const t of readJsonl(tradesFile)) {
    if (!t || !t.code) continue;
    const sig = `${t.code}|${t.action}|${t.qty}|${t.price}|${t.date}|${t.createdAt}`;
    if (existingTrades.has(sig)) continue;
    store.portfolio.appendTrade(t);
    existingTrades.add(sig);
    report.trades++;
  }

  // realtime alerts
  const rtDir = path.join(dataDir, 'realtime');
  const alertsDir = path.join(rtDir, 'alerts');
  if (fs.existsSync(alertsDir)) {
    for (const file of fs.readdirSync(alertsDir).filter(f => f.endsWith('.jsonl'))) {
      for (const e of readJsonl(path.join(alertsDir, file))) {
        if (!e || e.type !== 'alert' || !e.id) continue;
        if (store.alerts.getAlert(e.id)) continue;
        store.alerts.insertAlert({
          id: e.id, ts: e.ts, tradeDate: e.date || file.slice(0, 10), code: e.code, name: e.name,
          kind: e.kind, category: 'risk', level: e.level, message: e.message, startup: e.startup,
        });
        report.alerts++;
      }
    }
  }

  // daily
  const dailyDir = path.join(dataDir, 'daily');
  const snapDir = path.join(dailyDir, 'snapshots');
  if (fs.existsSync(snapDir)) {
    for (const file of fs.readdirSync(snapDir).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))) {
      const date = file.slice(0, 10);
      const data = readJson(path.join(snapDir, file));
      if (!data || !data.stocks) continue;
      for (const [code, snap] of Object.entries(data.stocks)) {
        store.quant.upsertDailySnapshot(date, code, snap, 'live');
        report.snapshots++;
      }
    }
  }
  const lessonsFile = path.join(dailyDir, 'lessons.json');
  const lessonsData = readJson(lessonsFile);
  if (lessonsData && Array.isArray(lessonsData.lessons)) {
    for (const l of lessonsData.lessons) {
      if (!l || !l.text) continue;
      const exists = store.quant.listLessons().some(x => x.id === l.id || (x.text === l.text && x.category === (l.category || '')));
      if (exists) continue;
      store.quant.addLesson(l);
      report.lessons++;
    }
  }
  store.settings.set('legacyImportDone', { at: new Date().toISOString(), dataDir, report });
  return { imported: report, skipped: false };
}

module.exports = { importLegacy };
