// src/store/alerts.js — 告警（硬风控 + 观察信号）
function mapAlert(r) {
  if (!r) return null;
  let payload = null;
  try { payload = r.payload_json ? JSON.parse(r.payload_json) : null; } catch (e) { payload = null; }
  return {
    id: r.id,
    ts: r.ts,
    tradeDate: r.trade_date,
    code: r.code,
    name: r.name || '',
    kind: r.kind,
    category: r.category || 'risk',
    level: r.level,
    message: r.message || '',
    payload,
    startup: !!r.startup,
    acked: !!r.acked,
    ackedAt: r.acked_at || null,
    snoozedUntil: r.snoozed_until || null,
  };
}

function createAlertsRepo(db) {
  const stmtIns = db.prepare(`INSERT OR IGNORE INTO alerts(id, ts, trade_date, code, name, kind, category, level, message, payload_json, startup, acked)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`);
  const stmtGet = db.prepare('SELECT * FROM alerts WHERE id = ?');
  const stmtAck = db.prepare('UPDATE alerts SET acked = 1, acked_at = ? WHERE id = ?');
  const stmtAckAll = db.prepare('UPDATE alerts SET acked = 1, acked_at = ? WHERE trade_date = ? AND acked = 0');
  const stmtSnooze = db.prepare('UPDATE alerts SET snoozed_until = ? WHERE id = ?');
  const stmtDates = db.prepare('SELECT DISTINCT trade_date FROM alerts ORDER BY trade_date DESC LIMIT ?');
  const stmtPurge = db.prepare('DELETE FROM alerts WHERE trade_date < ?');
  const stmtCount = db.prepare('SELECT COUNT(*) AS n FROM alerts');

  function insertAlert(a) {
    if (!a || !a.id) throw new Error('告警缺少 id');
    stmtIns.run(
      String(a.id), Number(a.ts) || Date.now(), a.tradeDate || new Date().toISOString().slice(0, 10),
      String(a.code), a.name || '', a.kind, a.category || 'risk', a.level || 'info',
      a.message || '', a.payload ? JSON.stringify(a.payload) : null, a.startup ? 1 : 0, a.acked ? 1 : 0,
    );
    return getAlert(a.id);
  }
  function getAlert(id) { return mapAlert(stmtGet.get(String(id))); }
  function listAlerts({ date, code, category, level, acked, startDate, endDate, limit = 500, offset = 0 } = {}) {
    const where = [];
    const params = [];
    if (date) { where.push('trade_date = ?'); params.push(String(date)); }
    if (startDate) { where.push('trade_date >= ?'); params.push(String(startDate)); }
    if (endDate) { where.push('trade_date <= ?'); params.push(String(endDate)); }
    if (code) { where.push('code = ?'); params.push(String(code)); }
    if (category) { where.push('category = ?'); params.push(String(category)); }
    if (level) { where.push('level = ?'); params.push(String(level)); }
    if (acked != null) { where.push('acked = ?'); params.push(acked ? 1 : 0); }
    const sql = `SELECT * FROM alerts ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ts DESC, id DESC LIMIT ? OFFSET ?`;
    const rows = db.prepare(sql).all(...params, Number(limit) || 500, Number(offset) || 0);
    return rows.map(mapAlert);
  }
  function countAlerts(filters = {}) {
    const where = [];
    const params = [];
    if (filters.date) { where.push('trade_date = ?'); params.push(String(filters.date)); }
    if (filters.category) { where.push('category = ?'); params.push(String(filters.category)); }
    if (filters.acked != null) { where.push('acked = ?'); params.push(filters.acked ? 1 : 0); }
    const row = db.prepare(`SELECT COUNT(*) AS n FROM alerts ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`).get(...params);
    return row ? row.n : 0;
  }
  function recentAlerts({ sinceTs, code, kind } = {}) {
    const where = ['ts >= ?'];
    const params = [Number(sinceTs) || 0];
    if (code) { where.push('code = ?'); params.push(String(code)); }
    if (kind) { where.push('kind = ?'); params.push(String(kind)); }
    return db.prepare(`SELECT * FROM alerts WHERE ${where.join(' AND ')} ORDER BY ts DESC`).all(...params).map(mapAlert);
  }
  function ack(id, ts = Date.now()) {
    const info = stmtAck.run(ts, String(id));
    return info.changes > 0 ? getAlert(id) : null;
  }
  function ackAll(date, ts = Date.now()) { return Number(stmtAckAll.run(ts, String(date)).changes) || 0; }
  function snooze(id, until) {
    const info = stmtSnooze.run(Number(until) || Date.now(), String(id));
    return info.changes > 0 ? getAlert(id) : null;
  }
  function listDates(limit = 60) { return stmtDates.all(limit).map(r => r.trade_date); }
  function purgeBefore(dateStr) { return Number(stmtPurge.run(String(dateStr)).changes) || 0; }
  function count() { return stmtCount.get().n; }

  return { insertAlert, getAlert, listAlerts, countAlerts, recentAlerts, ack, ackAll, snooze, listDates, purgeBefore, count };
}

module.exports = { createAlertsRepo, mapAlert };
