// src/store/quant.js — 量化结果、市场快照、每日快照/经验/规则/建议、扫描/回测记录
function parseJson(s, dflt = null) {
  if (s == null) return dflt;
  try { return JSON.parse(s); } catch (e) { return dflt; }
}

function createQuantRepo(db) {
  // ── quant_results ──
  const qrUnlatest = db.prepare('UPDATE quant_results SET is_latest = 0 WHERE kind = ? AND COALESCE(code, \'\') = ? AND COALESCE(period, \'\') = ? AND is_latest = 1');
  const qrIns = db.prepare(`INSERT INTO quant_results(code, kind, period, trade_date, computed_at, payload_json, bars_hash, is_latest)
    VALUES(?,?,?,?,?,?,?,1)`);
  const qrLatestOne = db.prepare(`SELECT * FROM quant_results WHERE kind = ? AND COALESCE(code,'') = ? AND COALESCE(period,'') = ? AND is_latest = 1 ORDER BY id DESC LIMIT 1`);
  const qrLatestKind = db.prepare(`SELECT * FROM quant_results WHERE kind = ? AND is_latest = 1 ORDER BY computed_at DESC`);
  const qrLatestAll = db.prepare(`SELECT * FROM quant_results WHERE is_latest = 1 ORDER BY kind, code`);
  const qrHistory = db.prepare(`SELECT * FROM quant_results WHERE kind = ? AND COALESCE(code,'') = ? ORDER BY id DESC LIMIT ?`);

  function mapQr(r) {
    if (!r) return null;
    return {
      id: r.id, code: r.code, kind: r.kind, period: r.period, tradeDate: r.trade_date,
      computedAt: r.computed_at, payload: parseJson(r.payload_json, {}), barsHash: r.bars_hash,
    };
  }
  function saveQuantResult({ code = null, kind, period = null, tradeDate = null, payload, barsHash = null, computedAt = null }) {
    db.exec('BEGIN IMMEDIATE');
    try {
      qrUnlatest.run(kind, code == null ? '' : String(code), period == null ? '' : String(period));
      qrIns.run(
        code == null ? null : String(code), kind, period == null ? null : String(period),
        tradeDate, computedAt || new Date().toISOString(), JSON.stringify(payload ?? null), barsHash,
      );
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch (e2) { /* ignore */ }
      throw e;
    }
    return getLatestQuant(kind, code, period);
  }
  function getLatestQuant(kind, code = null, period = null) {
    return mapQr(qrLatestOne.get(kind, code == null ? '' : String(code), period == null ? '' : String(period)));
  }
  function listLatestQuant(kind) {
    if (kind) return qrLatestKind.all(kind).map(mapQr);
    return qrLatestAll.all().map(mapQr);
  }
  function getQuantHistory(kind, code, limit = 60) {
    return qrHistory.all(kind, String(code), limit).map(mapQr);
  }

  // ── market_snapshots ──
  const msUnlatest = db.prepare('UPDATE market_snapshots SET is_latest = 0 WHERE kind = ? AND is_latest = 1');
  const msIns = db.prepare('INSERT INTO market_snapshots(ts, trade_date, kind, payload_json, is_latest) VALUES(?,?,?,?,1)');
  const msLatest = db.prepare('SELECT * FROM market_snapshots WHERE kind = ? AND is_latest = 1 ORDER BY id DESC LIMIT 1');
  const msListLatest = db.prepare('SELECT * FROM market_snapshots WHERE is_latest = 1 ORDER BY kind');
  function mapMs(r) {
    if (!r) return null;
    return { id: r.id, ts: r.ts, tradeDate: r.trade_date, kind: r.kind, payload: parseJson(r.payload_json, {}) };
  }
  function saveMarketSnapshot(kind, payload, { tradeDate = null, ts = null } = {}) {
    const now = ts || Date.now();
    db.exec('BEGIN IMMEDIATE');
    try {
      msUnlatest.run(kind);
      msIns.run(now, tradeDate || new Date(now).toISOString().slice(0, 10), kind, JSON.stringify(payload ?? null));
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch (e2) { /* ignore */ }
      throw e;
    }
    return getMarketSnapshot(kind);
  }
  function getMarketSnapshot(kind) { return mapMs(msLatest.get(kind)); }
  function listMarketSnapshots() {
    const out = {};
    for (const r of msListLatest.all()) out[r.kind] = mapMs(r);
    return out;
  }

  // ── daily_snapshots ──
  const dsUpsert = db.prepare(`INSERT INTO daily_snapshots(trade_date, code, origin, snapshot_json, outcome_json, backfilled_at, created_at)
    VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(trade_date, code, origin) DO UPDATE SET snapshot_json=excluded.snapshot_json`);
  const dsGet = db.prepare('SELECT * FROM daily_snapshots WHERE trade_date = ? AND code = ? AND origin = ?');
  const dsByDate = db.prepare('SELECT * FROM daily_snapshots WHERE trade_date = ? AND origin = ? ORDER BY code');
  const dsByCode = db.prepare('SELECT * FROM daily_snapshots WHERE code = ? AND origin = ? ORDER BY trade_date DESC LIMIT ?');
  const dsDates = db.prepare('SELECT DISTINCT trade_date FROM daily_snapshots WHERE origin = ? ORDER BY trade_date DESC LIMIT ?');
  const dsAllByOrigin = db.prepare('SELECT * FROM daily_snapshots WHERE origin = ? ORDER BY trade_date ASC, code ASC');
  const dsOutcome = db.prepare('UPDATE daily_snapshots SET outcome_json = ?, backfilled_at = ? WHERE trade_date = ? AND code = ? AND origin = ?');
  const dsCount = db.prepare('SELECT COUNT(*) AS n FROM daily_snapshots');

  function mapDs(r) {
    if (!r) return null;
    return {
      tradeDate: r.trade_date, code: r.code, origin: r.origin,
      snapshot: parseJson(r.snapshot_json, {}),
      outcome: parseJson(r.outcome_json, null),
      backfilledAt: r.backfilled_at, createdAt: r.created_at,
    };
  }
  function upsertDailySnapshot(tradeDate, code, snapshot, origin = 'live', createdAt = null) {
    dsUpsert.run(String(tradeDate), String(code), origin, JSON.stringify(snapshot ?? {}), null, null, createdAt || new Date().toISOString());
    return mapDs(dsGet.get(String(tradeDate), String(code), origin));
  }
  function getDailySnapshot(tradeDate, code, origin = 'live') {
    return mapDs(dsGet.get(String(tradeDate), String(code), origin));
  }
  function listDailySnapshotsByDate(tradeDate, origin = 'live') {
    return dsByDate.all(String(tradeDate), origin).map(mapDs);
  }
  function listDailySnapshotsByCode(code, origin = 'live', limit = 100) {
    return dsByCode.all(String(code), origin, limit).map(mapDs);
  }
  function listDailyDates(origin = 'live', limit = 120) {
    return dsDates.all(origin, limit).map(r => r.trade_date);
  }
  function listAllDailySnapshots(origin = 'live') {
    return dsAllByOrigin.all(origin).map(mapDs);
  }
  function setDailyOutcome(tradeDate, code, outcome, origin = 'live') {
    dsOutcome.run(JSON.stringify(outcome ?? null), new Date().toISOString(), String(tradeDate), String(code), origin);
    return getDailySnapshot(tradeDate, code, origin);
  }
  function countDailySnapshots() { return dsCount.get().n; }

  // ── lessons ──
  const lsList = db.prepare('SELECT * FROM lessons ORDER BY created_at DESC');
  const lsGet = db.prepare('SELECT * FROM lessons WHERE id = ?');
  const lsIns = db.prepare('INSERT INTO lessons(id, category, code, text, status, meta_json, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?)');
  const lsUpd = db.prepare('UPDATE lessons SET category=?, code=?, text=?, status=?, meta_json=?, updated_at=? WHERE id=?');
  const lsDel = db.prepare('DELETE FROM lessons WHERE id = ?');
  function mapLesson(r) {
    if (!r) return null;
    return {
      id: r.id, category: r.category || '', code: r.code || null, text: r.text,
      status: r.status || 'active', meta: parseJson(r.meta_json, {}), createdAt: r.created_at, updatedAt: r.updated_at,
    };
  }
  function listLessons() { return lsList.all().map(mapLesson); }
  function getLesson(id) { return mapLesson(lsGet.get(String(id))); }
  function addLesson(lesson) {
    const id = lesson.id || `L${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date().toISOString();
    lsIns.run(id, lesson.category || '', lesson.code || null, lesson.text, lesson.status || 'active', JSON.stringify(lesson.meta || {}), lesson.createdAt || now, now);
    return getLesson(id);
  }
  function updateLesson(id, patch = {}) {
    const cur = getLesson(id);
    if (!cur) return null;
    lsUpd.run(
      patch.category !== undefined ? patch.category : cur.category,
      patch.code !== undefined ? patch.code : cur.code,
      patch.text !== undefined ? patch.text : cur.text,
      patch.status !== undefined ? patch.status : cur.status,
      JSON.stringify(patch.meta !== undefined ? patch.meta : cur.meta),
      new Date().toISOString(), String(id),
    );
    return getLesson(id);
  }
  function upsertLessonByKey(lesson) {
    const all = listLessons();
    const hit = all.find(l => l.id === lesson.id || (lesson.meta && l.meta && lesson.meta.key && l.meta.key === lesson.meta.key));
    if (hit) return updateLesson(hit.id, lesson);
    return addLesson(lesson);
  }
  function removeLesson(id) { return lsDel.run(String(id)).changes > 0; }

  // ── pool_suggestions ──
  const psDelDate = db.prepare('DELETE FROM pool_suggestions WHERE date = ? AND applied = 0');
  const psIns = db.prepare(`INSERT INTO pool_suggestions(id, date, code, action, reason, strength, applied, created_at) VALUES(?,?,?,?,?,?,0,?)
    ON CONFLICT(id) DO UPDATE SET date=excluded.date, code=excluded.code, action=excluded.action, reason=excluded.reason, strength=excluded.strength`);
  const psByDate = db.prepare('SELECT * FROM pool_suggestions WHERE date = ? ORDER BY id');
  const psGet = db.prepare('SELECT * FROM pool_suggestions WHERE id = ?');
  const psApply = db.prepare('UPDATE pool_suggestions SET applied = 1, applied_at = ? WHERE id = ?');
  const psLatestDate = db.prepare('SELECT MAX(date) AS d FROM pool_suggestions');
  function mapPs(r) {
    if (!r) return null;
    return { id: r.id, date: r.date, code: r.code, action: r.action, reason: r.reason, strength: r.strength, applied: !!r.applied, appliedAt: r.applied_at, createdAt: r.created_at };
  }
  function replacePoolSuggestions(date, list) {
    db.exec('BEGIN IMMEDIATE');
    try {
      psDelDate.run(String(date));
      const now = new Date().toISOString();
      for (const s of list || []) {
        psIns.run(s.id, String(date), s.code, s.action, s.reason || '', s.strength || '', now);
      }
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch (e2) { /* ignore */ }
      throw e;
    }
    return listPoolSuggestions(date);
  }
  function listPoolSuggestions(date) {
    const d = date || (psLatestDate.get() || {}).d;
    return d ? psByDate.all(String(d)).map(mapPs) : [];
  }
  function getPoolSuggestion(id) { return mapPs(psGet.get(String(id))); }
  function markSuggestionApplied(id, ts = new Date().toISOString()) {
    psApply.run(ts, String(id));
    return getPoolSuggestion(id);
  }

  // ── saved_scans ──
  const ssIns = db.prepare('INSERT INTO saved_scans(name, criteria_json, pool_json, params_json, created_at) VALUES(?,?,?,?,?)');
  const ssList = db.prepare('SELECT * FROM saved_scans ORDER BY id DESC');
  const ssDel = db.prepare('DELETE FROM saved_scans WHERE id = ?');
  function mapSs(r) {
    return { id: r.id, name: r.name, criteria: parseJson(r.criteria_json, {}), pool: parseJson(r.pool_json, {}), params: parseJson(r.params_json, {}), createdAt: r.created_at };
  }
  function saveScan(scan) {
    const info = ssIns.run(scan.name || '未命名扫描', JSON.stringify(scan.criteria || {}), JSON.stringify(scan.pool || {}), JSON.stringify(scan.params || {}), new Date().toISOString());
    return mapSs(db.prepare('SELECT * FROM saved_scans WHERE id = ?').get(Number(info.lastInsertRowid)));
  }
  function listSavedScans() { return ssList.all().map(mapSs); }
  function removeSavedScan(id) { return ssDel.run(Number(id)).changes > 0; }

  // ── backtest_results ──
  const btIns = db.prepare('INSERT INTO backtest_results(code, strategy, params_json, result_json, created_at) VALUES(?,?,?,?,?)');
  const btList = db.prepare('SELECT * FROM backtest_results ORDER BY id DESC LIMIT ?');
  const btByCode = db.prepare('SELECT * FROM backtest_results WHERE code = ? ORDER BY id DESC LIMIT ?');
  function mapBt(r) {
    return { id: r.id, code: r.code, strategy: r.strategy, params: parseJson(r.params_json, {}), result: parseJson(r.result_json, {}), createdAt: r.created_at };
  }
  function saveBacktest(code, strategy, params, result) {
    const info = btIns.run(String(code), strategy, JSON.stringify(params || {}), JSON.stringify(result || {}), new Date().toISOString());
    return mapBt(db.prepare('SELECT * FROM backtest_results WHERE id = ?').get(Number(info.lastInsertRowid)));
  }
  function listBacktests({ code, limit = 50 } = {}) {
    return (code ? btByCode.all(String(code), limit) : btList.all(limit)).map(mapBt);
  }

  function stats() {
    return {
      quantResults: db.prepare('SELECT COUNT(*) AS n FROM quant_results').get().n,
      marketSnapshots: db.prepare('SELECT COUNT(*) AS n FROM market_snapshots').get().n,
      dailySnapshots: countDailySnapshots(),
      lessons: db.prepare('SELECT COUNT(*) AS n FROM lessons').get().n,
      backtests: db.prepare('SELECT COUNT(*) AS n FROM backtest_results').get().n,
    };
  }

  return {
    saveQuantResult, getLatestQuant, listLatestQuant, getQuantHistory,
    saveMarketSnapshot, getMarketSnapshot, listMarketSnapshots,
    upsertDailySnapshot, getDailySnapshot, listDailySnapshotsByDate, listDailySnapshotsByCode,
    listDailyDates, listAllDailySnapshots, setDailyOutcome, countDailySnapshots,
    listLessons, getLesson, addLesson, updateLesson, upsertLessonByKey, removeLesson,
    replacePoolSuggestions, listPoolSuggestions, getPoolSuggestion, markSuggestionApplied,
    saveScan, listSavedScans, removeSavedScan,
    saveBacktest, listBacktests,
    stats,
  };
}

module.exports = { createQuantRepo };
