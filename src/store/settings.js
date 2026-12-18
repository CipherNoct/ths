// src/store/settings.js — settings key-value (JSON)
function createSettingsRepo(db) {
  const stmtGet = db.prepare('SELECT value FROM settings WHERE key = ?');
  const stmtAll = db.prepare('SELECT key, value FROM settings');
  const stmtSet = db.prepare('INSERT INTO settings(key, value, updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at');
  const stmtDel = db.prepare('DELETE FROM settings WHERE key = ?');

  function get(key, dflt = undefined) {
    const row = stmtGet.get(key);
    if (!row) return dflt;
    try { return JSON.parse(row.value); } catch (e) { return dflt; }
  }
  function getAll() {
    const out = {};
    for (const row of stmtAll.all()) {
      try { out[row.key] = JSON.parse(row.value); } catch (e) { /* skip */ }
    }
    return out;
  }
  function set(key, value) {
    stmtSet.run(key, JSON.stringify(value), new Date().toISOString());
    return value;
  }
  function setMany(obj) {
    const ts = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const [k, v] of Object.entries(obj || {})) stmtSet.run(k, JSON.stringify(v), ts);
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch (e2) { /* ignore */ }
      throw e;
    }
    return obj;
  }
  function del(key) { stmtDel.run(key); }
  return { get, getAll, set, setMany, del };
}

module.exports = { createSettingsRepo };
