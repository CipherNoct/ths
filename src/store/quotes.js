// src/store/quotes.js — 最新行情、tick、分时
function mapQuote(r) {
  if (!r) return null;
  return {
    code: r.code,
    name: r.name || '',
    market: r.market || '',
    price: r.price,
    prevClose: r.prev_close,
    open: r.open,
    high: r.high,
    low: r.low,
    volume: r.volume,
    amount: r.amount,
    pct: r.pct,
    change: r.change,
    pe: r.pe,
    pb: r.pb,
    totalMv: r.total_mv,
    floatMv: r.float_mv,
    turnoverRate: r.turnover_rate,
    volumeRatio: r.volume_ratio,
    limitUp: r.limit_up,
    limitDown: r.limit_down,
    source: r.source || null,
    asOf: r.as_of || null,
    updatedAt: r.updated_at,
  };
}

const QUOTE_COLS = [
  'code', 'name', 'market', 'price', 'prev_close', 'open', 'high', 'low', 'volume', 'amount',
  'pct', 'change', 'pe', 'pb', 'total_mv', 'float_mv', 'turnover_rate', 'volume_ratio',
  'limit_up', 'limit_down', 'source', 'as_of',
];

function createQuotesRepo(db) {
  const stmtUpsert = db.prepare(`INSERT INTO quotes_latest(${QUOTE_COLS.join(',')}, updated_at)
    VALUES(${QUOTE_COLS.map(() => '?').join(',')}, ?)
    ON CONFLICT(code) DO UPDATE SET ${QUOTE_COLS.filter(c => c !== 'code').map(c => `${c}=excluded.${c}`).join(', ')}, updated_at=excluded.updated_at`);
  const stmtLatestAll = db.prepare('SELECT * FROM quotes_latest ORDER BY code ASC');
  const stmtLatestOne = db.prepare('SELECT * FROM quotes_latest WHERE code = ?');

  const tickIns = db.prepare(`INSERT INTO quote_ticks(code, ts, trade_date, price, pct, volume, amount, volume_ratio, turnover_rate, high, low, source)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`);
  const tickByCode = db.prepare('SELECT * FROM quote_ticks WHERE code = ? AND ts >= ? ORDER BY ts ASC LIMIT ?');
  const tickDateRange = db.prepare('SELECT * FROM quote_ticks WHERE code = ? AND ts BETWEEN ? AND ? ORDER BY ts ASC');
  const tickPurge = db.prepare('DELETE FROM quote_ticks WHERE trade_date < ?');
  const tickCount = db.prepare('SELECT COUNT(*) AS n FROM quote_ticks');

  const trendUpsert = db.prepare(`INSERT INTO trend_points(code, trade_date, time, price, volume, amount, avg_price)
    VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(code, trade_date, time) DO UPDATE SET price=excluded.price, volume=excluded.volume, amount=excluded.amount, avg_price=excluded.avg_price`);
  const trendGet = db.prepare('SELECT time, price, volume, amount, avg_price FROM trend_points WHERE code = ? AND trade_date = ? ORDER BY time ASC');
  const trendDates = db.prepare('SELECT DISTINCT trade_date FROM trend_points WHERE code = ? ORDER BY trade_date DESC');
  const trendPurge = db.prepare('DELETE FROM trend_points WHERE trade_date < ?');

  function upsertQuote(q) {
    if (!q || !q.code) return null;
    const ts = new Date().toISOString();
    const vals = [
      String(q.code), q.name != null ? q.name : null, q.market != null ? String(q.market) : null,
      q.price != null ? Number(q.price) : null, q.prevClose != null ? Number(q.prevClose) : null,
      q.open != null ? Number(q.open) : null, q.high != null ? Number(q.high) : null, q.low != null ? Number(q.low) : null,
      q.volume != null ? Number(q.volume) : null, q.amount != null ? Number(q.amount) : null,
      q.pct != null ? Number(q.pct) : null, q.change != null ? Number(q.change) : null,
      q.pe != null ? Number(q.pe) : null, q.pb != null ? Number(q.pb) : null,
      q.totalMv != null ? Number(q.totalMv) : null, q.floatMv != null ? Number(q.floatMv) : null,
      q.turnoverRate != null ? Number(q.turnoverRate) : null, q.volumeRatio != null ? Number(q.volumeRatio) : null,
      q.limitUp != null ? Number(q.limitUp) : null, q.limitDown != null ? Number(q.limitDown) : null,
      q.source || null, q.asOf || null, ts,
    ];
    stmtUpsert.run(...vals);
    return getLatest(q.code);
  }
  function upsertQuotes(rows) {
    if (!rows || !rows.length) return [];
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const q of rows) upsertQuote(q);
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch (e2) { /* ignore */ }
      throw e;
    }
    return rows.map(r => r && r.code).filter(Boolean).map(c => getLatest(c));
  }
  function getLatest(code) { return mapQuote(stmtLatestOne.get(String(code))); }
  function listLatest(codes) {
    const all = stmtLatestAll.all().map(mapQuote);
    if (!codes || !codes.length) return all;
    const set = new Set(codes.map(String));
    return all.filter(q => set.has(q.code));
  }

  function insertTicks(rows) {
    if (!rows || !rows.length) return 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const t of rows) {
        if (!t || !t.code) continue;
        tickIns.run(
          String(t.code), Number(t.ts) || Date.now(), t.tradeDate || '',
          t.price != null ? Number(t.price) : null, t.pct != null ? Number(t.pct) : null,
          t.volume != null ? Number(t.volume) : null, t.amount != null ? Number(t.amount) : null,
          t.volumeRatio != null ? Number(t.volumeRatio) : null, t.turnoverRate != null ? Number(t.turnoverRate) : null,
          t.high != null ? Number(t.high) : null, t.low != null ? Number(t.low) : null, t.source || null,
        );
      }
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch (e2) { /* ignore */ }
      throw e;
    }
    return rows.length;
  }
  function getTicks(code, { fromTs = 0, limit = 5000 } = {}) {
    return tickByCode.all(String(code), fromTs, limit).map(r => ({
      id: r.id, code: r.code, ts: r.ts, tradeDate: r.trade_date, price: r.price, pct: r.pct,
      volume: r.volume, amount: r.amount, volumeRatio: r.volume_ratio, turnoverRate: r.turnover_rate,
      high: r.high, low: r.low, source: r.source,
    }));
  }
  function getTicksBetween(code, fromTs, toTs) {
    return tickDateRange.all(String(code), fromTs, toTs).map(r => ({
      id: r.id, code: r.code, ts: r.ts, tradeDate: r.trade_date, price: r.price, pct: r.pct,
      volume: r.volume, amount: r.amount, volumeRatio: r.volume_ratio, source: r.source,
    }));
  }
  function purgeTicksBefore(dateStr) { return Number(tickPurge.run(dateStr).changes) || 0; }
  function countTicks() { return tickCount.get().n; }

  function saveTrend(code, tradeDate, points) {
    if (!points || !points.length) return 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      const sorted = points.slice().sort((a, b) => String(a.time).localeCompare(String(b.time)));
      for (const p of sorted) {
        trendUpsert.run(
          String(code), String(tradeDate), String(p.time),
          p.price != null ? Number(p.price) : null,
          p.volume != null ? Number(p.volume) : null,
          p.amount != null ? Number(p.amount) : null,
          p.avgPrice != null ? Number(p.avgPrice) : null,
        );
      }
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch (e2) { /* ignore */ }
      throw e;
    }
    return points.length;
  }
  function getTrend(code, tradeDate) {
    return trendGet.all(String(code), String(tradeDate)).map(r => ({
      time: r.time, price: r.price, volume: r.volume, amount: r.amount, avgPrice: r.avg_price,
    }));
  }
  function listTrendDates(code, limit = 20) {
    return trendDates.all(String(code)).slice(0, limit).map(r => r.trade_date);
  }
  function purgeTrendBefore(dateStr) { return Number(trendPurge.run(String(dateStr)).changes) || 0; }

  return {
    upsertQuote, upsertQuotes, getLatest, listLatest,
    insertTicks, getTicks, getTicksBetween, purgeTicksBefore, countTicks,
    saveTrend, getTrend, listTrendDates, purgeTrendBefore,
  };
}

module.exports = { createQuotesRepo, mapQuote };
