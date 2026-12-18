// src/services/backtest-service.js — 策略回测（6 策略 + 止损/滑点/一字板/在途剔除）
const { backtest, STRATEGIES } = require('../core/backtest');
const { inferMarket, normalizePeriod } = require('../core/quote-format');
const { loadKline, ttlMsForPeriod } = require('./kline-service');

const PPY = { day: 252, week: 52, month: 12, quarter: 4, '60min': 1008, '120min': 504 };
const clampScore = v => Math.max(0, Math.min(100, v));

function buildParams(strategy, opts = {}) {
  const p = {};
  if (strategy === 'ma-cross') {
    p.fast = Math.max(2, parseInt(opts.fast, 10) || 5);
    p.slow = Math.max(p.fast + 1, parseInt(opts.slow, 10) || 20);
  } else if (strategy === 'rsi') {
    p.period = Math.max(2, parseInt(opts.rsiPeriod || opts.periodN, 10) || 14);
    p.oversold = parseInt(opts.oversold, 10) || 30;
    p.overbought = parseInt(opts.overbought, 10) || 70;
  } else if (strategy === 'macd') {
    p.fast = parseInt(opts.fast, 10) || 12;
    p.slow = parseInt(opts.slow, 10) || 26;
    p.signal = parseInt(opts.signal, 10) || 9;
  } else if (strategy === 'score') {
    p.buy = clampScore(parseInt(opts.scoreBuy, 10) || 60);
    p.sell = clampScore(parseInt(opts.scoreSell, 10) || 40);
  } else if (strategy === 'resonance') {
    p.scoreBuy = clampScore(parseInt(opts.scoreMin, 10) || 60);
    p.adxMin = Math.max(0, parseInt(opts.adx, 10) || 25);
  }
  return p;
}

async function run(ctx, opts = {}) {
  const code = String(opts.code || '').trim();
  if (!code) throw new Error('缺少股票代码');
  const strategy = opts.strategy || 'ma-cross';
  if (!STRATEGIES[strategy]) throw new Error(`未知策略 "${strategy}"，可选: ${Object.keys(STRATEGIES).join('/')}`);
  const period = normalizePeriod(opts.period || 'day');
  const market = opts.market != null && opts.market !== '' ? String(opts.market) : (inferMarket(code) || '');
  if (!market) throw new Error('无法推断市场码');
  const count = Math.max(30, parseInt(opts.count, 10) || 500);
  const params = buildParams(strategy, opts);
  const fee = opts.fee != null && opts.fee !== '' ? parseFloat(opts.fee) : 0.0005;
  const slippage = opts.slippage != null && opts.slippage !== '' ? parseFloat(opts.slippage) : 0;
  const stopLossAtr = opts.stopLossAtr != null && opts.stopLossAtr !== '' ? parseFloat(opts.stopLossAtr) : 0;
  const limitCheck = !!opts.limitCheck;

  const bars = await loadKline(ctx, {
    code, market, period, count, adjust: opts.adjust || 'forward', source: opts.source,
  }, {
    maxAgeMs: ttlMsForPeriod(ctx.config, period),
    refresh: !!opts.refresh,
    excludeForming: !opts.includeForming,
  });
  if (bars.length < 30) throw new Error(`K 线数据太少（${bars.length} 根）`);

  const res = backtest(bars, strategy, params, {
    fee, slippage, stopLossAtr, limitCheck, periodsPerYear: PPY[period] || 252,
  });
  const meta = STRATEGIES[strategy];
  const out = {
    code, strategy, strategyLabel: meta.label, strategyDescribe: meta.describe(res.params),
    period, count: bars.length, barsInput: count,
    params: res.params,
    source: bars.source || null, asOf: bars.asOf || null,
    includeForming: !!opts.includeForming,
    ...res,
    barsData: bars,
    computedAt: new Date().toISOString(),
  };
  try { ctx.store.quant.saveBacktest(code, strategy, { ...params, period, count, fee, slippage, stopLossAtr, limitCheck }, res); } catch (e) { /* ignore */ }
  return out;
}

module.exports = { run, buildParams, STRATEGIES, PPY };
