// src/services/kline-service.js — K 线加载（SQLite 缓存 + 数据源降级 + 半截 K 线卫生）
const { PERIODS, normalizePeriod, inferMarket } = require('../core/quote-format');
const { toBeijingClock } = require('../core/trading-hours');

const DEFAULT_TTL_MIN = { day: 10, week: 30, month: 60, quarter: 60, '60min': 1, '120min': 1 };

function ttlMsForPeriod(config, period) {
  const k = normalizePeriod(period);
  const ttlMin = (config && config.cache && config.cache.ttlMinutes && config.cache.ttlMinutes[k] != null)
    ? config.cache.ttlMinutes[k]
    : DEFAULT_TTL_MIN[k];
  return (ttlMin != null ? ttlMin : 10) * 60 * 1000;
}

function isFormingBarNow(bars, nowMs) {
  if (!Array.isArray(bars) || bars.length === 0) return false;
  const { dateStr, minutes, wd } = toBeijingClock(nowMs);
  if (wd === 0 || wd === 6) return false;
  const last = bars[bars.length - 1];
  if (!last || !last.date) return false;
  const settle = 15 * 60 + 5;
  return String(last.date).slice(0, 10) === dateStr && minutes < settle;
}

function closedBars(bars, nowMs) {
  if (!isFormingBarNow(bars, nowMs)) return bars;
  return bars.slice(0, -1);
}

function toApiPeriod(period) {
  const p = String(period || 'day');
  if (PERIODS[p]) return PERIODS[p];
  return p;
}

function makeBarsMeta(bars, meta = {}) {
  Object.defineProperties(bars, {
    source: { value: meta.source || null, enumerable: false, configurable: true },
    asOf: { value: meta.asOf || null, enumerable: false, configurable: true },
    truncated: { value: !!meta.truncated, enumerable: false, configurable: true },
    cachedAt: { value: meta.cachedAt || null, enumerable: false, configurable: true },
    stale: { value: !!meta.stale, enumerable: false, configurable: true },
    period: { value: meta.period || null, enumerable: false, configurable: true },
    adjust: { value: meta.adjust || null, enumerable: false, configurable: true },
  });
  return bars;
}

/** 从数据源直接拉 K 线（不读写缓存） */
async function fetchKlineBars(ctx, params, opts = {}) {
  const cliPeriod = normalizePeriod(params.period);
  const apiPeriod = toApiPeriod(cliPeriod);
  const market = params.market != null ? String(params.market) : inferMarket(params.code);
  if (!market) throw new Error(`无法推断市场码 ${params.code}`);
  const ds = ctx.dataSource(opts.source || params.source);
  const bars = await ds.kline({
    code: String(params.code),
    market,
    period: apiPeriod,
    count: params.count || 250,
    adjust: params.adjust || 'forward',
  });
  if (!Array.isArray(bars) || !bars.length) throw new Error('未返回行情数据（可能代码/市场码不正确）');
  return bars;
}

/**
 * 缓存感知的 K 线加载（与 ths-cli loadKline 语义一致）。
 * params: { code, market, period (CLI 或 API 周期), count, adjust, source }
 * opts: { maxAgeMs, refresh, excludeForming, nowMs, source, allowStale }
 */
async function loadKline(ctx, params, opts = {}) {
  const code = String(params.code);
  const cliPeriod = normalizePeriod(params.period);
  const adjust = params.adjust || 'forward';
  const count = Math.max(1, Number(params.count) || 250);
  const market = params.market != null ? String(params.market) : (inferMarket(code) || '');
  const maxAgeMs = opts.maxAgeMs != null ? opts.maxAgeMs : ttlMsForPeriod(ctx.config, cliPeriod);
  const nowMs = opts.nowMs;

  const meta = ctx.store.klines.getMeta(code, cliPeriod, adjust);
  const explicitRefresh = !!(opts.refresh || params.refresh);
  const fresh = meta && meta.fetchedAt && (Date.now() - Date.parse(meta.fetchedAt) < maxAgeMs);
  const enough = meta && (meta.count >= count || (meta.truncated && meta.count > 0));

  if (!explicitRefresh && fresh && enough) {
    const all = ctx.store.klines.getBars(code, cliPeriod, adjust);
    let sliced = all.slice(-count);
    if (opts.excludeForming) sliced = closedBars(sliced, nowMs);
    return makeBarsMeta(sliced, {
      source: meta.source, asOf: meta.asOf, truncated: meta.truncated,
      cachedAt: meta.fetchedAt, period: cliPeriod, adjust,
    });
  }

  try {
    const bars = await fetchKlineBars(ctx, { ...params, market, period: cliPeriod, adjust, count }, { source: opts.source || params.source });
    // 与旧缓存按日期合并，防止短请求（如 120 根）削掉更早的历史
    let merged = bars;
    try {
      const old = ctx.store.klines.getBars(code, cliPeriod, adjust);
      if (old.length) {
        const map = new Map();
        for (const b of old) map.set(String(b.date), b);
        for (const b of bars) { if (!map.has(String(b.date))) map.set(String(b.date), b); }
        merged = [...map.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)));
      }
    } catch (e) { merged = bars; }
    ctx.store.klines.saveBars(code, cliPeriod, adjust, merged, {
      source: bars.source || null,
      asOf: bars.asOf || null,
      truncated: !!bars.truncated,
    });
    const full = ctx.store.klines.getBars(code, cliPeriod, adjust);
    let sliced = full.slice(-count);
    if (opts.excludeForming) sliced = closedBars(sliced, nowMs);
    return makeBarsMeta(sliced, {
      source: bars.source || null, asOf: bars.asOf || null, truncated: !!bars.truncated,
      cachedAt: new Date().toISOString(), period: cliPeriod, adjust,
    });
  } catch (e) {
    // 降级：有旧缓存时返回旧缓存并标记 stale（不掩盖错误）
    if (opts.allowStale !== false) {
      const all = ctx.store.klines.getBars(code, cliPeriod, adjust);
      if (all.length) {
        let sliced = all.slice(-count);
        if (opts.excludeForming) sliced = closedBars(sliced, nowMs);
        ctx.logger.warn(`K线刷新失败，使用陈旧缓存 ${code} ${cliPeriod}: ${e.message}`);
        return makeBarsMeta(sliced, {
          source: meta ? meta.source : null, asOf: meta ? meta.asOf : null,
          truncated: meta ? meta.truncated : false, cachedAt: meta ? meta.fetchedAt : null,
          stale: true, period: cliPeriod, adjust,
        });
      }
    }
    throw e;
  }
}

/** 数据指纹（用于跳过无变化重算） */
function barsHash(bars) {
  if (!Array.isArray(bars) || !bars.length) return null;
  const parts = [bars.length];
  for (const b of bars) parts.push(`${b.date}:${b.close}:${b.high}:${b.low}:${b.volume}`);
  let h = 2166136261;
  const s = parts.join('|');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

module.exports = {
  loadKline, fetchKlineBars, ttlMsForPeriod,
  isFormingBarNow, closedBars, toApiPeriod, normalizePeriod, makeBarsMeta, barsHash,
};
