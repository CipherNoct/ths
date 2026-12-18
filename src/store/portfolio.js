// src/store/portfolio.js — 持仓快照 + 交易流水
function mapPos(r) {
  if (!r) return null;
  return {
    code: r.code,
    name: r.name || '',
    market: r.market || '',
    qty: r.qty || 0,
    avgCost: r.avg_cost,
    stopPrice: r.stop_price,
    stopSource: r.stop_source || null,
    stopSetAt: r.stop_set_at || null,
    openedAt: r.opened_at,
    realizedPnl: r.realized_pnl || 0,
    violationStreak: r.violation_streak || 0,
    violationStart: r.violation_start,
    lastViolationDate: r.last_violation_date,
    lastRecoveryDate: r.last_recovery_date || null,
    note: r.note || '',
    updatedAt: r.updated_at,
  };
}

function mapTrade(r) {
  if (!r) return null;
  return {
    id: r.id,
    code: r.code,
    name: r.name || '',
    action: r.action,
    qty: r.qty,
    price: r.price,
    fee: r.fee || 0,
    realized: r.realized || 0,
    date: r.date,
    note: r.note || '',
    createdAt: r.created_at,
  };
}

function createPortfolioRepo(db) {
  const stmtPosList = db.prepare('SELECT * FROM positions ORDER BY code ASC');
  const stmtPosGet = db.prepare('SELECT * FROM positions WHERE code = ?');
  const stmtPosUpsert = db.prepare(`INSERT INTO positions(code, name, market, qty, avg_cost, stop_price, stop_source, stop_set_at, opened_at, realized_pnl, violation_streak, violation_start, last_violation_date, last_recovery_date, note, updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(code) DO UPDATE SET name=excluded.name, market=excluded.market, qty=excluded.qty, avg_cost=excluded.avg_cost,
      stop_price=excluded.stop_price, stop_source=excluded.stop_source, stop_set_at=excluded.stop_set_at,
      opened_at=excluded.opened_at, realized_pnl=excluded.realized_pnl,
      violation_streak=excluded.violation_streak, violation_start=excluded.violation_start,
      last_violation_date=excluded.last_violation_date, last_recovery_date=excluded.last_recovery_date,
      note=excluded.note, updated_at=excluded.updated_at`);
  const stmtPosDel = db.prepare('DELETE FROM positions WHERE code = ?');
  const stmtPosClear = db.prepare('DELETE FROM positions');

  const stmtTradeIns = db.prepare(`INSERT INTO trades(code, name, action, qty, price, fee, realized, date, note, created_at) VALUES(?,?,?,?,?,?,?,?,?,?)`);
  const stmtTradeList = db.prepare('SELECT * FROM trades ORDER BY date DESC, id DESC');
  const stmtTradeByCode = db.prepare('SELECT * FROM trades WHERE code = ? ORDER BY date DESC, id DESC');
  const stmtTradeCount = db.prepare('SELECT COUNT(*) AS n FROM trades');

  function positionsList() { return stmtPosList.all().map(mapPos); }
  function positionGet(code) { return mapPos(stmtPosGet.get(String(code))); }
  function positionUpsert(pos) {
    if (!pos || !pos.code) throw new Error('缺少持仓代码');
    stmtPosUpsert.run(
      String(pos.code),
      pos.name || '',
      pos.market || '',
      Number(pos.qty) || 0,
      pos.avgCost != null ? Number(pos.avgCost) : null,
      pos.stopPrice != null ? Number(pos.stopPrice) : null,
      pos.stopSource || null,
      pos.stopSetAt || null,
      pos.openedAt || null,
      Number(pos.realizedPnl) || 0,
      Number(pos.violationStreak) || 0,
      pos.violationStart || null,
      pos.lastViolationDate || null,
      pos.lastRecoveryDate || null,
      pos.note || '',
      new Date().toISOString(),
    );
    return positionGet(pos.code);
  }
  function positionRemove(code) { return stmtPosDel.run(String(code)).changes > 0; }
  function positionsClear() { stmtPosClear.run(); }

  function appendTrade(rec) {
    const info = stmtTradeIns.run(
      String(rec.code),
      rec.name || '',
      rec.action,
      Number(rec.qty) || 0,
      Number(rec.price) || 0,
      rec.fee != null ? Number(rec.fee) : 0,
      rec.realized != null ? Number(rec.realized) : 0,
      rec.date || new Date().toISOString().slice(0, 10),
      rec.note || '',
      rec.createdAt || new Date().toISOString(),
    );
    return { id: Number(info.lastInsertRowid), ...rec };
  }
  function listTrades({ code, limit } = {}) {
    const rows = code ? stmtTradeByCode.all(String(code)) : stmtTradeList.all();
    const mapped = rows.map(mapTrade);
    return limit ? mapped.slice(0, limit) : mapped;
  }
  function tradesByCode(code) { return stmtTradeByCode.all(String(code)).map(mapTrade); }
  function sumRealized() { return Number(db.prepare('SELECT COALESCE(SUM(realized), 0) AS s FROM trades').get().s) || 0; }
  function countTrades() { return stmtTradeCount.get().n; }

  return {
    positionsList, positionGet, positionUpsert, positionRemove, positionsClear,
    appendTrade, listTrades, tradesByCode, sumRealized, countTrades,
  };
}

module.exports = { createPortfolioRepo };
