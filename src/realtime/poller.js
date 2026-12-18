// src/realtime/poller.js — 盘中行情轮询引擎（交易时段 / 分层节奏 / 退避 / 降级）
const { marketPhase, shouldPoll, toBeijingClock } = require('../core/trading-hours');

class Poller {
  constructor({ ctx, watchService, intervalMs = 5000 }) {
    this.ctx = ctx;
    this.watchService = watchService;
    this.intervalMs = Math.max(2000, Number(intervalMs) || 5000);
    this.timer = null;
    this.running = false;
    this.inflight = false;
    this.consecFails = 0;
    this.lastSuccessAt = null;
    this.lastError = null;
    this.lastTickMs = null;
    this.lastPhase = null;
    this._stopped = true;
  }

  getSettings() {
    const st = this.ctx.store.settings.get('realtime', {}) || {};
    const cfg = (this.ctx.config && this.ctx.config.realtime) || {};
    const interval = Math.max(2000, Math.min(30000, Number(st.pollIntervalMs || this.intervalMs || cfg.pollIntervalMs || 5000)));
    const alertRules = { ...(cfg.alertRules || {}), ...(st.alertRules || {}) };
    const observeRules = { ...(cfg.observeRules || {}), ...(st.observeRules || {}) };
    const observeEnabled = st.observeEnabled != null ? !!st.observeEnabled : (cfg.observeEnabled !== false);
    return { intervalMs: interval, alertRules, observeRules, observeEnabled };
  }

  setIntervalMs(ms) {
    this.intervalMs = Math.max(2000, Math.min(30000, Number(ms) || 5000));
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._stopped = false;
    this._schedule(0);
  }

  stop() {
    this.running = false;
    this._stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  pause() {
    this.watchService.setPaused(true);
    this._emitStatus();
    return true;
  }

  resume() {
    this.watchService.setPaused(false);
    this.consecFails = 0;
    this._emitStatus();
    if (this.running && !this.inflight) {
      if (this.timer) clearTimeout(this.timer);
      this._schedule(100);
    }
    return true;
  }

  /** 立即刷新（不等定时器） */
  refreshNow() {
    if (this.inflight) return { skipped: true, reason: 'inflight' };
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this._runOnce(true);
    return { triggered: true };
  }

  _emitStatus(extra = {}) {
    if (!this.ctx.eventBus) return;
    this.ctx.eventBus.emit('status', { ...this.getStatus(), ...extra });
  }

  getStatus() {
    return {
      running: this.running,
      paused: this.watchService.state.paused,
      inflight: this.inflight,
      intervalMs: this.getSettings().intervalMs,
      consecutiveFailures: this.consecFails,
      lastSuccessAt: this.lastSuccessAt,
      lastError: this.lastError,
      lastTickMs: this.lastTickMs,
      phase: this.lastPhase,
      tickNo: this.watchService.state.tickNo,
      nextRunAt: this._nextAt || null,
    };
  }

  _schedule(delayMs) {
    if (!this.running || this._stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this._nextAt = Date.now() + delayMs;
    this.timer = setTimeout(() => { this._runOnce(); }, delayMs);
    if (this.timer.unref) this.timer.unref();
  }

  async _runOnce(force = false) {
    if (!this.running || this._stopped) return;
    if (this.inflight) return;
    const st = this.getSettings();
    const now = Date.now();
    const clock = marketPhase(now);
    this.lastPhase = clock.phase;

    if (this.watchService.state.paused) {
      this._schedule(Math.min(st.intervalMs, 2000));
      return;
    }

    if (!force && !shouldPoll(clock.phase)) {
      // 非轮询时段：低频检查时段边界
      const nextDelay = Math.min(30000, Math.max(5000, st.intervalMs * 2));
      this._schedule(nextDelay);
      this._emitStatus();
      return;
    }

    this.inflight = true;
    const t0 = Date.now();
    try {
      const payload = await this.watchService.runTick({
        now,
        rules: st.alertRules,
        observeRules: st.observeRules,
        observeEnabled: st.observeEnabled,
      });
      this.consecFails = 0;
      this.lastError = null;
      this.lastSuccessAt = Date.now();
      this.lastTickMs = Date.now() - t0;
      this._emitStatus();
      this._schedule(st.intervalMs);
    } catch (e) {
      this.consecFails += 1;
      this.lastError = e.message || String(e);
      this.watchService.state.lastError = this.lastError;
      this.ctx.logger.warn(`轮询失败 #${this.consecFails}: ${this.lastError}`);
      this._emitStatus({ error: this.lastError });
      const delay = Math.min(st.intervalMs * (2 ** Math.min(this.consecFails, 5)), 300000);
      this._schedule(delay);
    } finally {
      this.inflight = false;
    }
  }
}

module.exports = { Poller };
