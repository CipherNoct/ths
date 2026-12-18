// src/store/klines.js — K 线数据与元信息（按 code + period + adjust）
function createKlinesRepo(db) {
  const barDel = db.prepare('DELETE FROM klines WHERE code = ? AND period = ? AND adjust = ?');
  const barIns = db.prepare(`INSERT INTO klines(code, period, adjust, date, open, high, low, close, volume, amount)
    VALUES(?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(code, period, adjust, date) DO UPDATE SET open=excluded.open, high=excluded.high, low=excluded.low,
      close=excluded.close, volume=excluded.volume, amount=excluded.amount`);
  const barAll = db.prepare('SELECT date, open, high, low, close, volume, amount FROM klines WHERE code = ? AND period = ? AND adjust = ? ORDER BY date ASC');
  const barRange = db.prepare('SELECT date, open, high, low, close, volume, amount FROM klines WHERE code = ? AND period = ? AND adjust = ? AND date >= ? ORDER BY date ASC');
  const metaGet = db.prepare('SELECT * FROM kline_meta WHERE code = ? AND period = ? AND adjust = ?');
  const metaUpsert = db.prepare(`INSERT INTO kline_meta(code, period, adjust, fetched_at, source, as_of, count, truncated, forming_checked_at)
    VALUES(?,?,?,?,?,?,?,?,?)
    ON CONFLICT(code, period, adjust) DO UPDATE SET fetched_at=excluded.fetched_at, source=excluded.source,
      as_of=excluded.as_of, count=excluded.count, truncated=excluded.truncated, forming_checked_at=excluded.forming_checked_at`);
  const metaCount = db.prepare('SELECT COUNT(*) AS n FROM kline_meta');
  const barCount = db.prepare('SELECT COUNT(*) AS n FROM klines');
  const metaList = db.prepare('SELECT * FROM kline_meta ORDER BY fetched_at DESC');

  function mapBar(r) {
    return { date: r.date, open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume, amount: r.amount };
  }
  function getBars(code, period, adjust = 'forward', { fromDate } = {}) {
    const rows = fromDate
      ? barRange.all(String(code), String(period), String(adjust), String(fromDate))
      : barAll.all(String(code), String(period), String(adjust));
    return rows.map(mapBar);
  }
  function getMeta(code, period, adjust = 'forward') {
    const r = metaGet.get(String(code), String(period), String(adjust));
    if (!r) return null;
    return {
      code: r.code, period: r.period, adjust: r.adjust, fetchedAt: r.fetched_at,
      source: r.source, asOf: r.as_of, count: r.count, truncated: !!r.truncated,
      formingCheckedAt: r.forming_checked_at,
    };
  }
  function isFresh(code, period, adjust, maxAgeMs) {
    const meta = getMeta(code, period, adjust);
    if (!meta || !meta.fetchedAt) return false;
    const t = Date.parse(meta.fetchedAt);
    return Number.isFinite(t) && Date.now() - t < maxAgeMs;
  }
  function saveBars(code, period, adjust, bars, meta = {}) {
    if (!Array.isArray(bars)) return 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      barDel.run(String(code), String(period), String(adjust));
      for (const b of bars) {
        if (!b || !b.date) continue;
        barIns.run(
          String(code), String(period), String(adjust), String(b.date),
          b.open != null ? Number(b.open) : null, b.high != null ? Number(b.high) : null,
          b.low != null ? Number(b.low) : null, b.close != null ? Number(b.close) : null,
          b.volume != null ? Number(b.volume) : null, b.amount != null ? Number(b.amount) : null,
        );
      }
      metaUpsert.run(
        String(code), String(period), String(adjust),
        meta.fetchedAt || new Date().toISOString(),
        meta.source || null, meta.asOf || null,
        bars.length, meta.truncated ? 1 : 0, meta.formingCheckedAt || null,
      );
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch (e2) { /* ignore */ }
      throw e;
    }
    return bars.length;
  }
  function stats() {
    return { klineKeys: metaCount.get().n, klineBars: barCount.get().n };
  }
  function listMeta(limit = 200) { return metaList.all().slice(0, limit); }

  return { getBars, getMeta, isFresh, saveBars, stats, listMeta };
}

module.exports = { createKlinesRepo };
