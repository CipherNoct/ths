// 数字与时间格式化（统一口径）
export function num(v: any): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
export function fmtPrice(v: any, digits = 2): string {
  const n = num(v);
  return n == null ? '—' : n.toFixed(digits);
}

/**
 * 品种价格小数位：A 股个股 2 位；ETF/基金（5/15/16/18）、债券/可转债（10-19）、B 股（20/90）3 位。
 */
export function priceDigits(code?: any, market?: any): number {
  const c = String(code || '').trim();
  if (/^\d{6}$/.test(c) && /^(5|1\d|20|90)/.test(c)) return 3;
  const m = String(market || '').trim();
  if (m === '20' || m === '36') return 3;
  return 2;
}

export function fmtPriceFor(v: any, code?: any, market?: any): string {
  const n = num(v);
  if (n == null) return '—';
  return n.toFixed(priceDigits(code, market));
}
export function fmtSigned(v: any, digits = 2): string {
  const n = num(v);
  if (n == null) return '—';
  return `${n > 0 ? '+' : ''}${n.toFixed(digits)}`;
}
export function fmtPct(v: any, digits = 2): string {
  const n = num(v);
  if (n == null) return '—';
  return `${n > 0 ? '+' : ''}${n.toFixed(digits)}%`;
}
export function fmtAmount(v: any, digits = 2): string {
  const n = num(v);
  if (n == null) return '—';
  const a = Math.abs(n);
  if (a >= 1e8) return `${(n / 1e8).toFixed(digits)}亿`;
  if (a >= 1e4) return `${(n / 1e4).toFixed(digits)}万`;
  return n.toFixed(2);
}
export function fmtVolume(v: any): string {
  const n = num(v);
  if (n == null) return '—';
  // 源数据成交量单位为股
  const hands = n / 100;
  if (Math.abs(hands) >= 1e8) return `${(hands / 1e8).toFixed(2)}亿手`;
  if (Math.abs(hands) >= 1e4) return `${(hands / 1e4).toFixed(2)}万手`;
  return `${hands.toFixed(0)}手`;
}
export function fmtSignedMoney(v: any, digits = 0): string {
  const n = num(v);
  if (n == null) return '—';
  return `${n > 0 ? '+' : ''}${n.toFixed(digits)}`;
}
export function fmtNum(v: any, digits = 2): string {
  const n = num(v);
  return n == null ? '—' : n.toFixed(digits);
}
export function tone(v: any): 'up' | 'down' | 'flat' {
  const n = num(v);
  if (n == null || n === 0) return 'flat';
  return n > 0 ? 'up' : 'down';
}
function bjParts(ms: number) {
  const d = new Date(ms + 8 * 3600 * 1000);
  return {
    Y: d.getUTCFullYear(), M: d.getUTCMonth() + 1, D: d.getUTCDate(),
    h: d.getUTCHours(), m: d.getUTCMinutes(), s: d.getUTCSeconds(),
  };
}
export function fmtTime(ts: any): string {
  const n = num(ts);
  if (n == null || n <= 0) return '—';
  const d = bjParts(n);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${p(d.h)}:${p(d.m)}:${p(d.s)}`;
}
export function fmtDateTime(ts: any): string {
  const n = num(ts);
  if (n == null) return '—';
  const d = bjParts(n);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.Y}-${p(d.M)}-${p(d.D)} ${p(d.h)}:${p(d.m)}:${p(d.s)}`;
}
export function fmtShortTime(ts: any): string {
  const n = num(ts);
  if (n == null) return '—';
  const d = bjParts(n);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${p(d.h)}:${p(d.m)}`;
}
export function bjToday(): string {
  const now = new Date();
  const bj = new Date(now.getTime() + (now.getTimezoneOffset() + 480) * 60000);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${bj.getFullYear()}-${p(bj.getMonth() + 1)}-${p(bj.getDate())}`;
}

export const SIGNAL_GRADE_TONE: Record<string, string> = {
  'strong-bull': 'up',
  'bull': 'up',
  'bull-doubt': 'warn',
  'watch': 'flat',
  'bear-doubt': 'warn',
  'bear': 'down',
  'strong-bear': 'down',
};

export function alertLevelLabel(level: string): string {
  return ({ critical: '严重', warn: '警告', info: '提示', observe: '观察' } as Record<string, string>)[level] || level || '提示';
}
export function alertKindLabel(kind: string): string {
  const map: Record<string, string> = {
    stop: '破止损', support: '破支撑', resistance: '触压力', chase: '追高', drop: '急跌',
    vol: '放量', limitUp: '封涨停', limitDown: '封跌停',
    'observe-vwap-reclaim': '站上均价', 'observe-vwap-break': '跌破均价',
    'observe-fast-rise': '5分钟急拉', 'observe-fast-drop': '5分钟急跌',
    'observe-day-high-break': '日内新高', 'observe-rs-strong': '强于大盘', 'observe-rs-weak': '弱于大盘',
    'observe-5m-golden': '5分钟MACD金叉', 'observe-5m-dead': '5分钟MACD死叉',
    'observe-5m-ma-golden': '5分钟均线金叉', 'observe-5m-ma-dead': '5分钟均线死叉',
  };
  return map[kind] || kind;
}
export function statusTone(status: string): string {
  if (status === 'critical') return 'critical';
  if (status === 'warn') return 'warn';
  if (status === 'info') return 'info';
  if (status === 'observe') return 'observe';
  if (status === 'board' || status === 'frozen') return '';
  if (status === 'noquote') return 'warn';
  return '';
}
