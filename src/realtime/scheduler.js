// src/realtime/scheduler.js — 进程内任务调度器（交易时段感知 / 单飞 / 退避 / job_runs）
const { toBeijingClock, marketPhase } = require('../core/trading-hours');

function beijingDate(now = Date.now()) { return toBeijingClock(now).dateStr; }

class Scheduler {
  constructor(ctx, opts = {}) {
    this.ctx = ctx;
    this.timer = null;
    this.jobs = new Map();
    this.running = false;
    this.tickMs = opts.tickMs || 1000;
    this._ticking = false;
  }

  /**
   * 注册任务
   * @param {object} job
   *   name, description,
   *   everyMs?: 周期（毫秒）
   *   dailyAfter?: 'HH:MM'（工作日该时刻后每日一次）
   *   phases?: Array<'pre'|'auction'|'am'|'lunch'|'pm'|'post'|'weekend'> 仅这些时段运行
   *   weekdaysOnly?: boolean
   *   initialDelayMs?: 首次延迟
   *   skipWhenPaused?: bool
   *   handler: async (ctx, job, meta) => any
   */
  register(job) {
    if (!job || !job.name || typeof job.handler !== 'function') throw new Error('无效的定时任务定义');
    const now = Date.now();
    const entry = {
      ...job,
      enabled: this.ctx.store.settings.get(`jobDisabled.${job.name}`, false) !== true,
      running: false,
      startedAt: null,
      lastRun: null,
      lastError: null,
      lastSuccessDate: null,
      nextRunAt: now + (job.initialDelayMs != null ? job.initialDelayMs : 1000),
      consecutiveFailures: 0,
    };
    if (job.dailyAfter) {
      const clk = toBeijingClock(now);
      const after = this._beijingMs(clk.dateStr, job.dailyAfter);
      let lastDate = null;
      try {
        const last = this.ctx.store.jobs.lastSuccess(job.name);
        if (last && (last.finishedAt || last.startedAt)) lastDate = beijingDate(last.finishedAt || last.startedAt);
      } catch (e) { /* ignore */ }
      entry.lastSuccessDate = lastDate;
      // 启动补跑：已过执行时刻且今日未成功过 → 尽快补跑（weekdaysOnly 任务跳过周末）
      if ((!job.weekdaysOnly || (clk.wd >= 1 && clk.wd <= 5)) && now >= after && lastDate !== clk.dateStr) {
        entry.nextRunAt = now + (job.initialDelayMs != null ? job.initialDelayMs : 3000);
      } else {
        entry.nextRunAt = this._nextDailyAfter(job.dailyAfter, now);
      }
    }
    this.jobs.set(job.name, entry);
    return entry;
  }

  _beijingMs(dateStr, hhmm) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const [hh, mm] = hhmm.split(':').map(Number);
    return Date.UTC(y, m - 1, d, hh, mm) - 8 * 3600 * 1000;
  }

  _nextDailyAfter(hhmm, now) {
    const clk = toBeijingClock(now);
    let t = this._beijingMs(clk.dateStr, hhmm);
    if (t <= now) t += 24 * 3600 * 1000;
    return t;
  }

  _shouldRunByPhase(job, now) {
    const phase = marketPhase(now).phase;
    if (job.weekdaysOnly && (phase === 'weekend')) return false;
    if (Array.isArray(job.phases) && job.phases.length && !job.phases.includes(phase)) return false;
    if (job.skipWhenPaused && this.ctx.watchService && this.ctx.watchService.state.paused) return false;
    return true;
  }

  async runNow(name, trigger = 'manual', extra = {}) {
    const job = this.jobs.get(name);
    if (!job) throw new Error(`未知任务 "${name}"`);
    if (job.running) return { skipped: true, reason: 'already running', job: name };
    if (job.enabled === false && !extra.force) throw new Error(`任务 ${name} 已停用`);
    return this._execute(job, trigger, extra);
  }

  async _execute(job, trigger, extra = {}) {
    if (job.running) return { skipped: true, reason: 'already running', job: job.name };
    const now = Date.now();
    job.running = true;
    job.startedAt = now;
    let startRun = null;
    try {
      startRun = this.ctx.store.jobs.startRun(job.name, { trigger, meta: extra.meta || null });
      this.ctx.eventBus && this.ctx.eventBus.emit('job', { job: job.name, status: 'running', runId: startRun.id, trigger, startedAt: now });
    } catch (e) {
      job.running = false;
      job.startedAt = null;
      this.ctx.logger.warn(`任务 ${job.name} 启动记录失败: ${e.message}`);
      return { status: 'error', error: e.message };
    }
    let result;
    let status = 'success';
    let error = null;
    try {
      result = await job.handler(this.ctx, job, { trigger, now, extra });
      if (result && result.skipped) status = 'skipped';
    } catch (e) {
      status = 'error';
      error = e && e.message ? e.message : String(e);
      result = { error };
      this.ctx.logger.warn(`任务 ${job.name} 失败: ${error}`);
    }
    const meta = (result && typeof result === 'object') ? result : null;
    let run = null;
    try {
      run = this.ctx.store.jobs.finishRun(startRun.id, status, { meta, error });
    } catch (e) {
      this.ctx.logger.warn(`任务 ${job.name} 完成记录失败: ${e.message}`);
    }
    job.running = false;
    job.startedAt = null;
    job.lastRun = run;
    job.lastError = error;
    if (status === 'success' || status === 'skipped') {
      job.consecutiveFailures = 0;
      if (job.dailyAfter) {
        const doneAt = Date.now();
        const clk = toBeijingClock(doneAt);
        const afterMs = this._beijingMs(clk.dateStr, job.dailyAfter);
        // 只有到达计划时刻后的成功才记为“今日已完成”（15:05 前手动运行不跳过定时任务）
        if (doneAt >= afterMs) job.lastSuccessDate = beijingDate(doneAt);
      }
    } else {
      job.consecutiveFailures = Math.min(6, (job.consecutiveFailures || 0) + 1);
    }
    try {
      this.ctx.eventBus && this.ctx.eventBus.emit('job', { job: job.name, status, runId: startRun.id, error, durationMs: run ? run.durationMs : null });
    } catch (e) { /* ignore */ }
    return run || { status, error };
  }

  _scheduleNext(job, now) {
    if (job.dailyAfter) {
      // 当天 15:05 之后每天只跑一次；失败时 5 分钟后重试（最多到 23:59）
      const today = beijingDate(now);
      const clk = toBeijingClock(now);
      const after = this._beijingMs(clk.dateStr, job.dailyAfter);
      if (now >= after && (!job.weekdaysOnly || (clk.wd >= 1 && clk.wd <= 5)) && job.lastSuccessDate !== today) {
        if (job.consecutiveFailures > 0) {
          job.nextRunAt = now + Math.min(30 * 60 * 1000, 5 * 60 * 1000 * job.consecutiveFailures);
        } else {
          job.nextRunAt = now + 60 * 1000; // 等待触发（略延后避免同 tick 重复）
        }
      } else {
        this.ctx.store.settings;
        // 下一次 after 时间（weekdaysOnly 任务跳过周末）
        let next = this._nextDailyAfter(job.dailyAfter, now);
        if (job.weekdaysOnly) {
          let d = toBeijingClock(next);
          if (d.wd === 0) next += 24 * 3600 * 1000;
          else if (d.wd === 6) next += 2 * 24 * 3600 * 1000;
        }
        job.nextRunAt = next;
      }
      return;
    }
    const base = job.everyMs || 60000;
    let delay = base;
    if (job.phases && !this._shouldRunByPhase(job, now)) delay = Math.min(base, 15000);
    if (job.consecutiveFailures > 0) delay = Math.min(base * (2 ** job.consecutiveFailures), 300000);
    // 轻微抖动，避免多任务在同一毫秒打数据源
    delay += Math.floor(Math.random() * Math.min(500, base * 0.05));
    job.nextRunAt = now + delay;
  }

  async _tick() {
    if (this._ticking) return;
    this._ticking = true;
    try {
      const now = Date.now();
      for (const job of this.jobs.values()) {
        if (job.enabled === false || job.running) continue;
        if (job.nextRunAt > now) continue;
        if (job.dailyAfter) {
          const clk = toBeijingClock(now);
          const after = this._beijingMs(clk.dateStr, job.dailyAfter);
          const weekend = clk.wd === 0 || clk.wd === 6;
          if ((job.weekdaysOnly && weekend) || now < after || job.lastSuccessDate === clk.dateStr) {
            this._scheduleNext(job, now);
            continue;
          }
        } else if (!this._shouldRunByPhase(job, now)) {
          this._scheduleNext(job, now);
          continue;
        }
        if (job.watchServicePaused && this.ctx.watchService && this.ctx.watchService.state.paused) {
          this._scheduleNext(job, now);
          continue;
        }
        // 单飞但异步执行，不阻塞其他任务
        this._execute(job, 'schedule').finally(() => this._scheduleNext(job, Date.now())).catch(() => {});
      }
    } catch (e) {
      this.ctx.logger.warn('调度器 tick 异常', e.message);
    } finally {
      this._ticking = false;
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.timer = setInterval(() => { this._tick(); }, this.tickMs);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  setEnabled(name, enabled) {
    const job = this.jobs.get(name);
    if (!job) throw new Error(`未知任务 "${name}"`);
    job.enabled = !!enabled;
    try { this.ctx.store.settings.set(`jobDisabled.${name}`, !enabled); } catch (e) { /* ignore */ }
    if (enabled && job.nextRunAt < Date.now()) job.nextRunAt = Date.now() + 500;
    return job.enabled;
  }

  getJobs() {
    const now = Date.now();
    return [...this.jobs.values()].map(j => ({
      name: j.name,
      description: j.description || '',
      enabled: j.enabled !== false,
      running: !!j.running,
      startedAt: j.startedAt,
      everyMs: j.everyMs || null,
      dailyAfter: j.dailyAfter || null,
      phases: j.phases || null,
      nextRunAt: j.nextRunAt,
      nextRunInMs: Math.max(0, (j.nextRunAt || 0) - now),
      lastRun: j.lastRun || null,
      lastError: j.lastError || null,
    }));
  }
}

module.exports = { Scheduler };
