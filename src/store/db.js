// src/store/db.js — SQLite 连接与 schema（node:sqlite，单写者）
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA_VERSION = 2;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS watchlist (
  code TEXT PRIMARY KEY,
  name TEXT,
  market TEXT,
  group_name TEXT DEFAULT '默认',
  tags TEXT DEFAULT '[]',
  note TEXT,
  sort_order INTEGER DEFAULT 0,
  enabled INTEGER DEFAULT 1,
  added_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS positions (
  code TEXT PRIMARY KEY,
  name TEXT,
  market TEXT,
  qty INTEGER NOT NULL DEFAULT 0,
  avg_cost REAL,
  stop_price REAL,
  stop_source TEXT,
  stop_set_at TEXT,
  opened_at TEXT,
  realized_pnl REAL DEFAULT 0,
  violation_streak INTEGER DEFAULT 0,
  violation_start TEXT,
  last_violation_date TEXT,
  last_recovery_date TEXT,
  note TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  name TEXT,
  action TEXT NOT NULL CHECK(action IN ('buy','sell')),
  qty INTEGER NOT NULL,
  price REAL NOT NULL,
  fee REAL DEFAULT 0,
  realized REAL DEFAULT 0,
  date TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trades_code_date ON trades(code, date);

CREATE TABLE IF NOT EXISTS names (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS quotes_latest (
  code TEXT PRIMARY KEY,
  name TEXT,
  market TEXT,
  price REAL,
  prev_close REAL,
  open REAL,
  high REAL,
  low REAL,
  volume REAL,
  amount REAL,
  pct REAL,
  change REAL,
  pe REAL,
  pb REAL,
  total_mv REAL,
  float_mv REAL,
  turnover_rate REAL,
  volume_ratio REAL,
  limit_up REAL,
  limit_down REAL,
  source TEXT,
  as_of TEXT,
  raw_json TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS klines (
  code TEXT NOT NULL,
  period TEXT NOT NULL,
  adjust TEXT NOT NULL DEFAULT 'forward',
  date TEXT NOT NULL,
  open REAL,
  high REAL,
  low REAL,
  close REAL,
  volume REAL,
  amount REAL,
  PRIMARY KEY (code, period, adjust, date)
);
CREATE INDEX IF NOT EXISTS idx_klines_code_period ON klines(code, period, adjust, date);

CREATE TABLE IF NOT EXISTS kline_meta (
  code TEXT NOT NULL,
  period TEXT NOT NULL,
  adjust TEXT NOT NULL DEFAULT 'forward',
  fetched_at TEXT NOT NULL,
  source TEXT,
  as_of TEXT,
  count INTEGER,
  truncated INTEGER DEFAULT 0,
  forming_checked_at TEXT,
  PRIMARY KEY (code, period, adjust)
);

CREATE TABLE IF NOT EXISTS quote_ticks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  ts INTEGER NOT NULL,
  trade_date TEXT NOT NULL,
  price REAL,
  pct REAL,
  volume REAL,
  amount REAL,
  volume_ratio REAL,
  turnover_rate REAL,
  high REAL,
  low REAL,
  source TEXT
);
CREATE INDEX IF NOT EXISTS idx_ticks_code_ts ON quote_ticks(code, ts);
CREATE INDEX IF NOT EXISTS idx_ticks_date ON quote_ticks(trade_date);

CREATE TABLE IF NOT EXISTS trend_points (
  code TEXT NOT NULL,
  trade_date TEXT NOT NULL,
  time TEXT NOT NULL,
  price REAL,
  volume REAL,
  amount REAL,
  avg_price REAL,
  PRIMARY KEY (code, trade_date, time)
);

CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY,
  ts INTEGER NOT NULL,
  trade_date TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT,
  kind TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'risk',
  level TEXT NOT NULL,
  message TEXT,
  payload_json TEXT,
  startup INTEGER DEFAULT 0,
  acked INTEGER DEFAULT 0,
  acked_at INTEGER,
  snoozed_until INTEGER
);
CREATE INDEX IF NOT EXISTS idx_alerts_date_ts ON alerts(trade_date, ts);
CREATE INDEX IF NOT EXISTS idx_alerts_code_kind ON alerts(code, kind, ts);

CREATE TABLE IF NOT EXISTS quant_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT,
  kind TEXT NOT NULL,
  period TEXT,
  trade_date TEXT,
  computed_at TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  bars_hash TEXT,
  is_latest INTEGER DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_quant_lookup ON quant_results(kind, code, period, trade_date);
CREATE INDEX IF NOT EXISTS idx_quant_latest ON quant_results(kind, code, is_latest);

CREATE TABLE IF NOT EXISTS market_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  trade_date TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  is_latest INTEGER DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_market_latest ON market_snapshots(kind, is_latest);

CREATE TABLE IF NOT EXISTS daily_snapshots (
  trade_date TEXT NOT NULL,
  code TEXT NOT NULL,
  origin TEXT NOT NULL DEFAULT 'live',
  snapshot_json TEXT NOT NULL,
  outcome_json TEXT,
  backfilled_at TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (trade_date, code, origin)
);

CREATE TABLE IF NOT EXISTS lessons (
  id TEXT PRIMARY KEY,
  category TEXT,
  code TEXT,
  text TEXT NOT NULL,
  status TEXT DEFAULT 'active',
  meta_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pool_suggestions (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  code TEXT,
  action TEXT NOT NULL,
  reason TEXT,
  strength TEXT,
  applied INTEGER DEFAULT 0,
  applied_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS saved_scans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  criteria_json TEXT NOT NULL,
  pool_json TEXT,
  params_json TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS backtest_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  strategy TEXT NOT NULL,
  params_json TEXT,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS job_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  duration_ms INTEGER,
  trigger TEXT,
  meta_json TEXT,
  error TEXT
);
CREATE INDEX IF NOT EXISTS idx_job_runs_job_time ON job_runs(job, started_at);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  kind TEXT NOT NULL,
  name TEXT,
  status TEXT,
  duration_ms INTEGER,
  detail_json TEXT
);

CREATE TABLE IF NOT EXISTS watch_state (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  date TEXT NOT NULL,
  state_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

function openDb(file) {
  if (file !== ':memory:') {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA foreign_keys = ON');
  initSchema(db);
  try {
    if (file !== ':memory:') fs.chmodSync(file, 0o600);
  } catch (e) { /* ignore */ }
  return db;
}

/** 轻量列迁移：已有库新增列（CREATE TABLE IF NOT EXISTS 不会改旧表） */
function ensureColumn(db, table, col, ddl) {
  try {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(r => r.name);
    if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  } catch (e) { /* ignore */ }
}

function initSchema(db) {
  const row = db.prepare('PRAGMA user_version').get();
  const ver = row && (row.user_version ?? row['user_version']) || 0;
  if (ver < SCHEMA_VERSION) {
    db.exec(SCHEMA_SQL);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  } else {
    // 确保表存在（新环境 user_version 可能被外部设置）
    db.exec(SCHEMA_SQL);
  }
  ensureColumn(db, 'trades', 'realized', 'realized REAL DEFAULT 0');
  ensureColumn(db, 'positions', 'stop_source', 'stop_source TEXT');
  ensureColumn(db, 'positions', 'stop_set_at', 'stop_set_at TEXT');
  ensureColumn(db, 'positions', 'last_recovery_date', 'last_recovery_date TEXT');
}

/** 简易查询包装（命名参数不支持时用位置参数） */
function q(db, sql) {
  return db.prepare(sql);
}

/** 事务包装（node:sqlite 同步 API） */
function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const ret = fn();
    db.exec('COMMIT');
    return ret;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch (e2) { /* ignore */ }
    throw e;
  }
}

module.exports = { openDb, transaction, q, SCHEMA_VERSION };
