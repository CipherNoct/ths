// src/services/alert-service.js — 告警持久化 / 冷却 / 确认 / 静默
const { toBeijingClock } = require('../core/trading-hours');

function beijingDate(ts) {
  return toBeijingClock(ts).dateStr;
}

function createAlertService(ctx) {
  function createAlert(a, opts = {}) {
    const ts = Number(a.ts) || Date.now();
    const tradeDate = a.tradeDate || opts.tradeDate || beijingDate(ts);
    const id = a.id || `${ts}-${a.code}-${a.kind}`;
    const rec = {
      id, ts, tradeDate,
      code: String(a.code), name: a.name || '',
      kind: a.kind, category: a.category || 'risk', level: a.level || 'info',
      message: a.message || '', payload: a.payload || null,
      startup: !!a.startup, acked: !!a.acked,
    };
    let stored;
    try {
      stored = ctx.store.alerts.insertAlert(rec);
    } catch (e) {
      ctx.logger.warn('告警写入失败', e.message);
      stored = rec;
    }
    if (ctx.eventBus) ctx.eventBus.emit('alert', stored);
    return stored;
  }

  function isSnoozed(code, kind, now = Date.now()) {
    try {
      const row = ctx.store.db.prepare('SELECT 1 AS x FROM alerts WHERE code = ? AND kind = ? AND snoozed_until IS NOT NULL AND snoozed_until > ? LIMIT 1')
        .get(String(code), String(kind), Number(now));
      return !!(row && row.x);
    } catch (e) { return false; }
  }

  function isCoolingDown(code, kind, cooldownMs, now = Date.now()) {
    if (!cooldownMs) return false;
    const since = now - cooldownMs;
    const recent = ctx.store.alerts.recentAlerts({ sinceTs: since, code, kind });
    return recent.length > 0;
  }

  function list(opts = {}) {
    return ctx.store.alerts.listAlerts(opts);
  }

  function summary(date) {
    const d = date || beijingDate();
    const all = ctx.store.alerts.listAlerts({ date: d, limit: 2000 });
    const byLevel = { critical: 0, warn: 0, info: 0, observe: 0 };
    let unacked = 0;
    let risk = 0;
    for (const a of all) {
      byLevel[a.level] = (byLevel[a.level] || 0) + 1;
      if (!a.acked) unacked++;
      if (a.category === 'risk') risk++;
    }
    const positions = ctx.store.portfolio.positionsList().filter(p => p.qty > 0);
    const brokenPositions = positions.filter(p => {
      const q = ctx.store.quotes.getLatest(p.code);
      return p.stopPrice != null && q && q.price != null && q.price <= p.stopPrice;
    }).length;
    const maxStreak = positions.reduce((m, p) => Math.max(m, p.violationStreak || 0), 0);
    return {
      date: d,
      total: all.length,
      risk,
      observe: all.filter(a => a.category === 'observe').length,
      unacked,
      byLevel,
      brokenPositions,
      maxViolationStreak: maxStreak,
    };
  }

  function ack(id) {
    const rec = ctx.store.alerts.ack(id, Date.now());
    if (rec && ctx.eventBus) ctx.eventBus.emit('alert_ack', { id, acked: true, alert: rec });
    return rec;
  }
  function ackAll(date) {
    const n = ctx.store.alerts.ackAll(date || beijingDate(), Date.now());
    if (ctx.eventBus) ctx.eventBus.emit('alert_ack', { id: '*', date: date || beijingDate(), count: n });
    return n;
  }
  function snooze(id, until) {
    const rec = ctx.store.alerts.snooze(id, until);
    if (rec && ctx.eventBus) ctx.eventBus.emit('alert_ack', { id, snoozedUntil: until, alert: rec });
    return rec;
  }
  function get(id) { return ctx.store.alerts.getAlert(id); }

  return { createAlert, isCoolingDown, isSnoozed, list, summary, ack, ackAll, snooze, get };
}

module.exports = { createAlertService, beijingDate };
