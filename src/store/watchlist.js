// src/store/watchlist.js — 自选股 + 名称缓存
function mapWatchRow(r) {
  if (!r) return null;
  let tags = [];
  try { tags = JSON.parse(r.tags || '[]'); } catch (e) { tags = []; }
  return {
    code: r.code,
    name: r.name || '',
    market: r.market || '',
    groupName: r.group_name || '默认',
    group: r.group_name || '默认',
    tags,
    note: r.note || '',
    sortOrder: r.sort_order || 0,
    enabled: !!r.enabled,
    addedAt: r.added_at,
  };
}

function createWatchlistRepo(db) {
  const stmtList = db.prepare('SELECT * FROM watchlist ORDER BY sort_order ASC, added_at ASC');
  const stmtGet = db.prepare('SELECT * FROM watchlist WHERE code = ?');
  const stmtInsert = db.prepare(`INSERT INTO watchlist(code, name, market, group_name, tags, note, sort_order, enabled, added_at)
    VALUES(?,?,?,?,?,?,?,?,?)`);
  const stmtUpdate = db.prepare(`UPDATE watchlist SET name=?, market=?, group_name=?, tags=?, note=?, sort_order=?, enabled=? WHERE code=?`);
  const stmtDelete = db.prepare('DELETE FROM watchlist WHERE code = ?');
  const stmtClear = db.prepare('DELETE FROM watchlist');

  const nameGet = db.prepare('SELECT name FROM names WHERE code = ?');
  const nameSet = db.prepare('INSERT INTO names(code, name, updated_at) VALUES(?,?,?) ON CONFLICT(code) DO UPDATE SET name=excluded.name, updated_at=excluded.updated_at');
  const nameAll = db.prepare('SELECT code, name FROM names');

  function list() { return stmtList.all().map(mapWatchRow); }
  function get(code) { return mapWatchRow(stmtGet.get(String(code))); }
  function add(item) {
    if (!item || !item.code) throw new Error('缺少股票代码');
    const code = String(item.code);
    if (stmtGet.get(code)) return false;
    stmtInsert.run(
      code,
      item.name != null ? String(item.name) : '',
      item.market != null ? String(item.market) : '',
      item.groupName || item.group || '默认',
      JSON.stringify(Array.isArray(item.tags) ? item.tags : []),
      item.note || '',
      Number.isFinite(Number(item.sortOrder)) ? Number(item.sortOrder) : 0,
      item.enabled === false ? 0 : 1,
      item.addedAt || new Date().toISOString(),
    );
    return true;
  }
  function update(code, patch = {}) {
    const cur = stmtGet.get(String(code));
    if (!cur) return false;
    const next = {
      ...mapWatchRow(cur),
      ...patch,
    };
    if (patch.groupName === undefined && patch.group !== undefined) next.groupName = patch.group;
    stmtUpdate.run(
      next.name || '',
      next.market || '',
      next.groupName || '默认',
      JSON.stringify(Array.isArray(next.tags) ? next.tags : []),
      next.note || '',
      Number.isFinite(Number(next.sortOrder)) ? Number(next.sortOrder) : 0,
      next.enabled === false ? 0 : 1,
      String(code),
    );
    return true;
  }
  function remove(code) { return stmtDelete.run(String(code)).changes > 0; }
  function clear() { stmtClear.run(); }

  function getName(code) {
    const r = nameGet.get(String(code));
    return r ? r.name : null;
  }
  function setName(code, name) {
    if (!code || !name) return;
    nameSet.run(String(code), String(name), new Date().toISOString());
  }
  function allNames() {
    const out = {};
    for (const r of nameAll.all()) out[r.code] = r.name;
    return out;
  }

  return { list, get, add, update, remove, clear, getName, setName, allNames };
}

module.exports = { createWatchlistRepo };
