// src/services/settings-service.js — 可运行时修改的设置（settings 表覆盖 config 默认）
const KEYS = new Set([
  'realtime', 'account', 'display', 'retention', 'observe', 'alert',
]);

function defaultSettings(config) {
  const rt = (config && config.realtime) || {};
  const acc = (config && config.account) || {};
  return {
    realtime: {
      pollIntervalMs: rt.pollIntervalMs || 5000,
      alertRules: {
        chasePct: (rt.alertRules && rt.alertRules.chasePct) != null ? rt.alertRules.chasePct : 7,
        dropPct: (rt.alertRules && rt.alertRules.dropPct) != null ? rt.alertRules.dropPct : -5,
        volRatio: (rt.alertRules && rt.alertRules.volRatio) != null ? rt.alertRules.volRatio : 3,
        cooldownSec: (rt.alertRules && rt.alertRules.cooldownSec) != null ? rt.alertRules.cooldownSec : 300,
      },
      observeRules: {
        fastRisePct5m: (rt.observeRules && rt.observeRules.fastRisePct5m) != null ? rt.observeRules.fastRisePct5m : 2,
        fastDropPct5m: (rt.observeRules && rt.observeRules.fastDropPct5m) != null ? rt.observeRules.fastDropPct5m : -2,
        rsStrongPct: (rt.observeRules && rt.observeRules.rsStrongPct) != null ? rt.observeRules.rsStrongPct : 3,
        rsWeakPct: (rt.observeRules && rt.observeRules.rsWeakPct) != null ? rt.observeRules.rsWeakPct : -3,
        vwapBandPct: (rt.observeRules && rt.observeRules.vwapBandPct) != null ? rt.observeRules.vwapBandPct : 0.15,
        dayHighVolRatio: (rt.observeRules && rt.observeRules.dayHighVolRatio) != null ? rt.observeRules.dayHighVolRatio : 1.2,
        cooldownSec: (rt.observeRules && rt.observeRules.cooldownSec) != null ? rt.observeRules.cooldownSec : 600,
      },
      observeEnabled: rt.observeEnabled !== false,
    },
    account: {
      capital: Number(acc.capital) || 0,
      riskPerTrade: Number(acc.riskPerTrade) || 5000,
    },
    display: {
      theme: 'dark',
      colorScheme: 'cn',
      density: 'compact',
    },
    retention: {
      ticksDays: (config.retention && config.retention.ticksDays) || 30,
      trendDays: (config.retention && config.retention.trendDays) || 60,
      alertsDays: (config.retention && config.retention.alertsDays) || 180,
      jobRunsDays: (config.retention && config.retention.jobRunsDays) || 30,
      auditDays: (config.retention && config.retention.auditDays) || 30,
    },
    notification: {
      sound: true,
      browserNotification: false,
    },
  };
}

function deepClone(o) { return JSON.parse(JSON.stringify(o)); }

function deepMerge(base, over) {
  if (over == null) return base;
  if (typeof base !== 'object' || base === null || Array.isArray(base) || typeof over !== 'object' || over === null || Array.isArray(over)) return over;
  const out = { ...base };
  for (const k of Object.keys(over)) out[k] = deepMerge(base[k], over[k]);
  return out;
}

function createSettingsService(ctx) {
  function getEffective() {
    const defaults = defaultSettings(ctx.config);
    const stored = ctx.store.settings.getAll();
    const merged = deepClone(defaults);
    for (const k of ['realtime', 'account', 'display', 'retention', 'notification']) {
      if (stored[k] != null) merged[k] = deepMerge(merged[k], stored[k]);
    }
    // 兼容旧版本单独存的 alertRules 等字段
    return merged;
  }

  function validatePatch(patch) {
    const out = {};
    if (!patch || typeof patch !== 'object') throw new Error('无效设置');
    if (patch.realtime) {
      const r = { ...patch.realtime };
      if (r.pollIntervalMs != null) {
        const n = Number(r.pollIntervalMs);
        if (!Number.isFinite(n) || n < 2000 || n > 30000) throw new Error('轮询间隔需在 2000–30000 ms 之间');
        r.pollIntervalMs = Math.round(n);
      }
      if (r.alertRules) {
        const a = { ...r.alertRules };
        for (const [k, min, max] of [['chasePct', 1, 30], ['dropPct', -30, -1], ['volRatio', 0.5, 30], ['cooldownSec', 0, 3600]]) {
          if (a[k] != null) {
            const n = Number(a[k]);
            if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${k} 超出范围 [${min}, ${max}]`);
            a[k] = n;
          }
        }
        r.alertRules = a;
      }
      if (r.observeRules) {
        const a = { ...r.observeRules };
        for (const [k, min, max] of [['fastRisePct5m', 0.1, 20], ['fastDropPct5m', -20, -0.1], ['rsStrongPct', 0.5, 20], ['rsWeakPct', -20, -0.5], ['vwapBandPct', 0, 5], ['dayHighVolRatio', 0, 20], ['cooldownSec', 0, 3600]]) {
          if (a[k] != null) {
            const n = Number(a[k]);
            if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${k} 超出范围 [${min}, ${max}]`);
            a[k] = n;
          }
        }
        r.observeRules = a;
      }
      if (r.observeEnabled != null) r.observeEnabled = !!r.observeEnabled;
      out.realtime = r;
    }
    if (patch.account) {
      const a = { ...patch.account };
      if (a.capital != null) {
        const n = Number(a.capital);
        if (!Number.isFinite(n) || n < 0) throw new Error('账户资金必须为非负数');
        a.capital = n;
      }
      if (a.riskPerTrade != null) {
        const n = Number(a.riskPerTrade);
        if (!Number.isFinite(n) || n <= 0) throw new Error('单笔风险额必须为正数');
        a.riskPerTrade = n;
      }
      out.account = a;
    }
    if (patch.display) {
      const d = { ...patch.display };
      if (d.theme != null && !['dark', 'light', 'system'].includes(d.theme)) throw new Error('theme 仅支持 dark/light/system');
      if (d.colorScheme != null && !['cn', 'intl', 'colorblind'].includes(d.colorScheme)) throw new Error('colorScheme 仅支持 cn/intl/colorblind');
      if (d.density != null && !['compact', 'comfortable'].includes(d.density)) throw new Error('density 仅支持 compact/comfortable');
      out.display = d;
    }
    if (patch.retention) {
      const r = { ...patch.retention };
      for (const k of ['ticksDays', 'trendDays', 'alertsDays', 'jobRunsDays', 'auditDays']) {
        if (r[k] != null) {
          const n = Number(r[k]);
          if (!Number.isFinite(n) || n < 1 || n > 3650) throw new Error(`${k} 需为 1–3650 天`);
          r[k] = Math.round(n);
        }
      }
      out.retention = r;
    }
    if (patch.notification) {
      out.notification = {
        sound: patch.notification.sound != null ? !!patch.notification.sound : undefined,
        browserNotification: patch.notification.browserNotification != null ? !!patch.notification.browserNotification : undefined,
      };
      if (out.notification.sound === undefined) delete out.notification.sound;
      if (out.notification.browserNotification === undefined) delete out.notification.browserNotification;
    }
    return out;
  }

  function update(patch) {
    const valid = validatePatch(patch);
    const cur = getEffective();
    const nextStored = {};
    for (const k of Object.keys(valid)) {
      nextStored[k] = deepMerge(cur[k], valid[k]);
    }
    ctx.store.settings.setMany(nextStored);
    if (nextStored.realtime && ctx.poller && nextStored.realtime.pollIntervalMs != null) {
      ctx.poller.setIntervalMs(nextStored.realtime.pollIntervalMs);
    }
    return getEffective();
  }

  const RESETTABLE = ['realtime', 'account', 'display', 'retention', 'notification'];
  function reset(section) {
    if (section) {
      if (!RESETTABLE.includes(String(section))) throw new Error(`未知设置分区 "${section}"`);
      ctx.store.settings.del(String(section));
    } else {
      for (const k of RESETTABLE) ctx.store.settings.del(k);
    }
    return getEffective();
  }

  function getPublicDisplay() { return getEffective().display; }
  return { getEffective, update, reset, defaultSettings, validatePatch, getPublicDisplay };
}

module.exports = { createSettingsService, defaultSettings };
