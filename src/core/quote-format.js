// src/core/quote-format.js — 纯函数：参数解析/市场推断/行情与K线格式化/CSV
// 从 ths-cli lib/commands/helpers.js 抽取的纯逻辑部分（无终端渲染依赖）。

const SITE = '10jqka.com.cn';

function escapeExpression(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function leadingPositional(args) {
  const a = args && args[0];
  return a != null && !String(a).startsWith('--') ? a : undefined;
}

function getFlag(args, flag, defaultValue) {
  const idx = args.indexOf(flag);
  if (idx === -1) return defaultValue;
  const val = args[idx + 1];
  if (val === undefined || typeof val !== 'string' || val.startsWith('--')) return defaultValue;
  return val;
}

const PERIODS = {
  day: 'day_1',
  week: 'week_1',
  month: 'month_1',
  quarter: 'quarter_1',
  '60min': 'min_60',
  '120min': 'min_120',
};

const API_TO_CLI_PERIOD = {
  day_1: 'day',
  week_1: 'week',
  month_1: 'month',
  quarter_1: 'quarter',
  min_60: '60min',
  min_120: '120min',
};

/** CLI/API 周期 → 规范 CLI 周期 key（day/week/month/quarter/60min/120min） */
function normalizePeriod(period) {
  const p = String(period || 'day');
  if (API_TO_CLI_PERIOD[p]) return API_TO_CLI_PERIOD[p];
  if (PERIODS[p]) return p;
  return p;
}

/** API time_period → CLI 周期 key */
function periodKey(period) {
  return API_TO_CLI_PERIOD[period] || period;
}

function inferMarket(code) {
  const c = String(code);
  if (/^6/.test(c)) return '17';
  if (/^[03]/.test(c)) return '33';
  if (/^5/.test(c)) return '20';
  if (/^1[56]/.test(c)) return '36';
  if (/^88/.test(c)) return '48';
  return null;
}

function isBoardIndex(code) {
  return /^88\d{4}$/.test(String(code));
}

/**
 * 价格小数位：A 股个股 2 位；ETF/基金（5/15/16/18）、债券/可转债（10-19）、B 股（20/90）3 位。
 * @param {string} code
 * @param {string} [market] 市场码（20/36 为基金兜底）
 */
function priceDigits(code, market) {
  const c = String(code || '').trim();
  if (/^\d{6}$/.test(c) && /^(5|1\d|20|90)/.test(c)) return 3;
  const m = String(market || '').trim();
  if (m === '20' || m === '36') return 3;
  return 2;
}

function formatKline(value, period) {
  // 时间戳统一按北京时间（UTC+8）格式化，避免进程 TZ 导致日期错位/60分 K 同日多根撞键
  const d = new Date(Number(value[0]) + 8 * 3600 * 1000);
  const pad = n => String(n).padStart(2, '0');
  const p = String(period || '');
  const withTime = /min|60|120/.test(p);
  const dateStr = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}${withTime ? ` ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` : ''}`;
  return {
    date: dateStr,
    open: value[1],
    high: value[2],
    low: value[3],
    close: value[4],
    volume: value[5],
    amount: value[6],
  };
}

function formatSearchRow(row, head) {
  const map = {};
  if (Array.isArray(head)) {
    head.forEach((h, i) => { map[h.id] = row[i]; });
  }
  return {
    code: map.hq_code != null ? map.hq_code : row[0],
    name: map.stock_name != null ? map.stock_name : row[1],
    spell: map.simple_spell != null ? map.simple_spell : row[2],
    market: map.market_label != null ? map.market_label : (map.hq_market != null ? map.hq_market : ''),
  };
}

function fmtNum(n, digits = 2) {
  if (typeof n !== 'number' || !isFinite(n)) return n == null ? '' : String(n);
  const abs = Math.abs(n);
  if (abs >= 1e8) return (n / 1e8).toFixed(digits) + '亿';
  if (abs >= 1e4) return (n / 1e4).toFixed(digits) + '万';
  return String(Math.round(n * 100) / 100);
}

function toCsv(rows, cols) {
  const esc = v => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const header = cols.map(c => esc(c.header)).join(',');
  const body = rows.map(r => cols.map(c => esc(r[c.key])).join(','));
  return [header, ...body].join('\n');
}

// 实时行情快照字段映射（Bridge quota multi_last_snapshot / realhead 共用）
const QUOTE_FIELDS = {
  '6': 'prevClose',
  '7': 'open',
  '8': 'high',
  '9': 'low',
  '10': 'price',
  '13': 'volume',
  '19': 'amount',
  '69': 'limitUp',
  '70': 'limitDown',
  '199112': 'pct',
  '264648': 'change',
  '3153': 'pe',
  '592920': 'pb',
  '3475914': 'totalMv',
  '3541450': 'floatMv',
  '1968584': 'turnoverRate',
  '1771976': 'volumeRatio',
};

function formatQuote(qd) {
  if (!qd || !Array.isArray(qd.data_fields) || !Array.isArray(qd.value) || !Array.isArray(qd.value[0])) return null;
  const row = qd.value[0];
  const out = { code: qd.code, market: qd.market, raw: row };
  qd.data_fields.forEach((f, i) => {
    const name = QUOTE_FIELDS[f];
    if (name) out[name] = row[i];
  });
  return out;
}

function formatQuotes(qdList) {
  return (qdList || []).map(formatQuote).filter(Boolean);
}

function fmtTime(ts) {
  if (ts == null) return '-';
  const d = new Date(Number(ts) + 8 * 3600 * 1000);
  const pad = n => String(n).padStart(2, '0');
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

function formatTrend(qd) {
  if (!qd || !Array.isArray(qd.value)) return [];
  const idx = {};
  (qd.data_fields || []).forEach((f, i) => { idx[f] = i; });
  const tsIdx = idx['1'], priceIdx = idx['10'], volIdx = idx['13'], amtIdx = idx['19'];
  return qd.value.map(row => ({
    time: tsIdx != null ? fmtTime(row[tsIdx]) : '-',
    price: priceIdx != null ? row[priceIdx] : undefined,
    volume: volIdx != null ? row[volIdx] : undefined,
    amount: amtIdx != null ? row[amtIdx] : undefined,
  }));
}

function formatTurnover(charts) {
  if (!charts) return null;
  const header = {};
  (charts.header || []).forEach(h => { header[h.key] = { name: h.name, value: h.val }; });
  const points = (charts.point_list || []).map(p => ({ ts: p[0], value: p[1] }));
  return { name: charts.name, header, points };
}

/** 解析 K 线参数（纯函数版，原 commands/kline.js） */
function parseKlineParams({ code, period = 'day', count = 250, adjust = 'forward', market = null } = {}) {
  if (!code) throw new Error('缺少股票代码');
  const apiPeriod = PERIODS[period] || period;
  if (!/^(day|week|month|quarter|60min|120min)$/.test(period)) {
    throw new Error(`未知周期 "${period}"，可选: ${Object.keys(PERIODS).join('/')}`);
  }
  const n = Math.max(1, parseInt(count, 10) || 250);
  if (!['forward', 'backward', 'none'].includes(adjust)) {
    throw new Error(`未知复权 "${adjust}"，可选: forward/backward/none`);
  }
  const mk = market != null ? String(market) : inferMarket(code);
  if (!mk) throw new Error('无法推断市场码（4/8 开头北交所/其他市场，请指定 market）');
  return { code: String(code), market: mk, period: apiPeriod, cliPeriod: period, count: n, adjust };
}

module.exports = {
  SITE,
  escapeExpression,
  getFlag,
  leadingPositional,
  PERIODS,
  API_TO_CLI_PERIOD,
  normalizePeriod,
  periodKey,
  inferMarket,
  isBoardIndex,
  priceDigits,
  formatKline,
  formatSearchRow,
  fmtNum,
  toCsv,
  QUOTE_FIELDS,
  formatQuote,
  formatQuotes,
  formatTrend,
  formatTurnover,
  fmtTime,
  parseKlineParams,
};
