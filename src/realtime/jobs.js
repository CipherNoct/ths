// src/realtime/jobs.js — 注册后台量化/维护任务到调度器
const { toBeijingClock } = require('../core/trading-hours');
const { resolvePath } = require('../config');
const { loadKline, ttlMsForPeriod } = require('../services/kline-service');
const { refreshTechnical, refreshMarket, refreshSectors, refreshTrend, refreshRisk, saveIntradayFeatures } = require('../services/quant-service');
const { dailyRun } = require('../services/daily-service');

const pad2 = n => String(n).padStart(2, '0');
function daysAgoBeijing(n) {
  const clk = toBeijingClock();
  const t = Date.UTC(clk.year, clk.month - 1, clk.day) - n * 86400000;
  const d = new Date(t);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function inTradeWindow(now = Date.now()) {
  const c = toBeijingClock(now);
  if (c.wd === 0 || c.wd === 6) return false;
  return c.minutes >= 9 * 60 && c.minutes <= 15 * 60 + 35;
}

/** 定时任务：工作日 09:00–15:35 之外只允许首次（启动）运行，避免夜间/周末反复打数据源 */
function skipOutsideWindow(meta, job) {
  if (meta && meta.trigger === 'schedule' && job && job.lastRun && !inTradeWindow()) {
    return { skipped: true, reason: 'outside_trading_window' };
  }
  return null;
}

function registerJobs(ctx, scheduler, watchService, poller) {
  const sched = ctx.config.scheduler || {};
  const rt = ctx.config.realtime || {};
  const ret = ctx.config.retention || {};

  scheduler.register({
    name: 'levels_refresh',
    description: '刷新监控池参照位（支撑/压力/固化止损）与摘要',
    everyMs: Math.max(60000, Number(rt.levelsRefreshMs) || 1800000),
    initialDelayMs: 1500,
    handler: async (c, job, meta) => {
      const skip = skipOutsideWindow(meta, job);
      if (skip) return skip;
      await watchService.refreshPool();
      const levels = await watchService.buildLevels(watchService.state.items);
      return { pool: watchService.state.items.length, levels: Object.keys(levels).length };
    },
  });

  scheduler.register({
    name: 'kline_refresh',
    description: '监控池日 K 增量刷新（TTL 感知）',
    everyMs: Math.max(30000, (Number(sched.klineRefreshSec) || 60) * 1000),
    phases: ['pre', 'auction', 'am', 'lunch', 'pm', 'post'],
    weekdaysOnly: true,
    skipWhenPaused: true,
    initialDelayMs: 4000,
    handler: async (c, job, meta) => {
      const skip = skipOutsideWindow(meta, job);
      if (skip) return skip;
      if (!watchService.state.items.length) await watchService.refreshPool();
      const items = watchService.state.items;
      let fetched = 0, failed = 0;
      for (const it of items) {
        try {
          await loadKline(ctx, {
            code: it.code, market: it.market || '', period: 'day', count: 250, adjust: 'forward',
          }, { maxAgeMs: Math.max(30000, (Number(sched.klineRefreshSec) || 60) * 1000), excludeForming: false });
          fetched++;
        } catch (e) { failed++; }
      }
      return { total: items.length, fetched, failed };
    },
  });

  scheduler.register({
    name: 'quant_technical',
    description: '个股技术面量化（指标/评分/信号/多周期）',
    everyMs: Math.max(30000, (Number(sched.technicalSec) || 180) * 1000),
    initialDelayMs: 6000,
    handler: async (c, job, meta) => {
      const skip = skipOutsideWindow(meta, job);
      if (skip) return skip;
      return refreshTechnical(ctx, watchService, { force: !!(meta.extra && meta.extra.force), refresh: !!(meta.extra && meta.extra.refresh) });
    },
  });

  scheduler.register({
    name: 'intraday_persist',
    description: '持久化盘中特征（VWAP/涨速/5分钟指标）',
    everyMs: 60000,
    phases: ['am', 'pm'],
    initialDelayMs: 15000,
    handler: async () => saveIntradayFeatures(ctx, watchService),
  });

  scheduler.register({
    name: 'market_refresh',
    description: '大盘情绪/指数趋势/环境仓位系数',
    everyMs: Math.max(30000, (Number(sched.marketRefreshSec) || 300) * 1000),
    initialDelayMs: 2000,
    handler: async (c, job, meta) => {
      const skip = skipOutsideWindow(meta, job);
      if (skip) return skip;
      return refreshMarket(ctx);
    },
  });

  scheduler.register({
    name: 'sectors_refresh',
    description: '板块强弱 / 资金流',
    everyMs: Math.max(60000, (Number(sched.sectorsRefreshSec) || 600) * 1000),
    phases: ['pre', 'auction', 'am', 'lunch', 'pm', 'post'],
    initialDelayMs: 5000,
    handler: async (c, job, meta) => {
      const skip = skipOutsideWindow(meta, job);
      if (skip) return skip;
      return refreshSectors(ctx);
    },
  });

  scheduler.register({
    name: 'trend_refresh',
    description: '监控池分时数据刷新（详情与 VWAP 基准）',
    everyMs: Math.max(60000, Number(sched.trendRefreshSec) || 180000),
    phases: ['auction', 'am', 'lunch', 'pm'],
    weekdaysOnly: true,
    skipWhenPaused: true,
    initialDelayMs: 8000,
    handler: async (c, job, meta) => {
      const skip = skipOutsideWindow(meta, job);
      if (skip) return skip;
      return refreshTrend(ctx, watchService, {});
    },
  });

  scheduler.register({
    name: 'risk_portfolio',
    description: '组合风控画像 / 持仓破位违规计数',
    everyMs: Math.max(60000, (Number(sched.riskSec) || 300) * 1000),
    initialDelayMs: 7000,
    handler: async (c, job, meta) => {
      const skip = skipOutsideWindow(meta, job);
      if (skip) return skip;
      return refreshRisk(ctx, watchService);
    },
  });

  scheduler.register({
    name: 'daily_close',
    description: '每日收盘：快照 + 3/5日回填 + 复盘统计 + 规则/池建议',
    dailyAfter: sched.dailyCloseTime || '15:05',
    weekdaysOnly: true,
    initialDelayMs: 10000,
    handler: async () => {
      const r = await dailyRun(ctx, { force: false, refresh: false });
      if (ctx.eventBus) ctx.eventBus.emit('quant', { code: null, kind: 'daily_close', payload: { date: r.date, stocks: r.stocks.length, warnings: r.warnings.length } });
      return { date: r.date, stocks: r.stocks.length, filled: r.filled, warnings: r.warnings.length };
    },
  });

  scheduler.register({
    name: 'data_maintenance',
    description: '保留期清理 / 数据库检查点 / 自动备份',
    dailyAfter: '00:10',
    initialDelayMs: 30000,
    handler: async () => runMaintenance(ctx),
  });

  async function runMaintenance(ctx) {
    const out = { purged: {}, backup: null, errors: [] };
    const now = Date.now();
    const R = ctx.store.settings.get('retention', {}) || {};
    const ticksDays = R.ticksDays || ret.ticksDays || 30;
    const trendDays = R.trendDays || ret.trendDays || 60;
    const alertsDays = R.alertsDays || ret.alertsDays || 180;
    const jobRunsDays = R.jobRunsDays || ret.jobRunsDays || 30;
    const auditDays = R.auditDays || ret.auditDays || 30;
    try { out.purged.ticks = ctx.store.quotes.purgeTicksBefore(daysAgoBeijing(ticksDays)); } catch (e) { out.errors.push(e.message); }
    try { out.purged.trends = ctx.store.quotes.purgeTrendBefore(daysAgoBeijing(trendDays)); } catch (e) { out.errors.push(e.message); }
    try { out.purged.alerts = ctx.store.alerts.purgeBefore(daysAgoBeijing(alertsDays)); } catch (e) { out.errors.push(e.message); }
    try { out.purged.jobRuns = ctx.store.jobs.purgeRunsBefore(now - jobRunsDays * 86400000); } catch (e) { out.errors.push(e.message); }
    try { out.purged.audit = ctx.store.jobs.purgeAuditBefore(now - auditDays * 86400000); } catch (e) { out.errors.push(e.message); }
    // 量化历史/市场快照/回测记录保留期清理
    const quantDays = R.quantDays || (ret.quantDays || 30);
    const marketDays = R.marketDays || (ret.marketDays || 30);
    const backtestDays = R.backtestDays || (ret.backtestDays || 180);
    try {
      const cut = daysAgoBeijing(quantDays);
      out.purged.quantResults = Number(ctx.store.db.prepare('DELETE FROM quant_results WHERE is_latest = 0 AND substr(computed_at, 1, 10) < ?').run(cut).changes) || 0;
      out.purged.marketSnapshots = Number(ctx.store.db.prepare('DELETE FROM market_snapshots WHERE is_latest = 0 AND trade_date < ?').run(daysAgoBeijing(marketDays)).changes) || 0;
      out.purged.backtests = Number(ctx.store.db.prepare('DELETE FROM backtest_results WHERE substr(created_at, 1, 10) < ?').run(daysAgoBeijing(backtestDays)).changes) || 0;
    } catch (e) { out.errors.push(`history: ${e.message}`); }
    try {
      const dir = resolvePath(ctx.config, (ctx.config.storage && ctx.config.storage.backupsDir) || 'data/backups');
      const clk = toBeijingClock();
      const dest = `${dir}/workbench-${clk.dateStr}.db`;
      ctx.store.backup(dest);
      out.backup = dest;
      // 保留最近 7 个备份（含 manual-*.db）
      const fs = require('fs');
      const files = fs.readdirSync(dir).filter(f => /\.db$/.test(f)).map(f => ({ f, m: fs.statSync(`${dir}/${f}`).mtimeMs })).sort((a, b) => b.m - a.m);
      for (const x of files.slice(7)) {
        try { fs.unlinkSync(`${dir}/${x.f}`); } catch (e) { /* ignore */ }
      }
    } catch (e) { out.errors.push(`backup: ${e.message}`); }
    try { ctx.store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch (e) { /* ignore */ }
    if (ctx.eventBus) ctx.eventBus.emit('job', { job: 'data_maintenance', status: 'success', meta: out });
    return out;
  }

  return { runMaintenance };
}

module.exports = { registerJobs, daysAgoBeijing };
