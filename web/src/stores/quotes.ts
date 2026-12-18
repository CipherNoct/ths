// 实时行情/监控盘口 store
import { defineStore } from 'pinia';
import { api } from '@/api/rest';
import { alertLevelLabel, alertKindLabel } from '@/composables/useFormat';

export interface QuoteRow {
  code: string; name: string; market?: string; groupName?: string; tags?: string[]; held?: boolean; isBoard?: boolean;
  price: number | null; pct: number | null; change: number | null;
  open: number | null; high: number | null; low: number | null; prevClose: number | null;
  volume: number | null; amount: number | null; turnoverRate: number | null; volumeRatio: number | null;
  pe: number | null; pb: number | null; totalMv: number | null; floatMv: number | null;
  limitUp: number | null; limitDown: number | null;
  source?: string | null; asOf?: string | null; stale?: boolean; noQuote?: boolean;
  support: number | null; resistance: number | null; stop: number | null; stopSource?: string | null; stopBroken?: boolean;
  distSupPct: number | null; distResPct: number | null; distStopPct: number | null;
  score: number | null; signal: string | null; signalGrade: string | null; signalLabel: string | null;
  conflicts?: string[]; patterns?: string[]; status: string; statusLabel: string;
  observeKinds?: any[]; features?: any; spark?: number[]; cond?: any;
  flash?: 'up' | 'down' | null;
}

export const useQuotesStore = defineStore('quotes', {
  state: () => ({
    rows: [] as QuoteRow[],
    alerts: [] as any[],
    observeFeed: [] as any[],
    phase: '',
    label: '',
    inSession: false,
    date: '',
    paused: false,
    tickNo: 0,
    lastTickAt: 0 as number,
    source: null as string | null,
    tick: 0,
    loading: false,
    error: '' as string,
    lastPayloadTs: 0,
    poller: null as any,
    alertSummary: null as any,
    priceMap: {} as Record<string, number>,
    flashMap: {} as Record<string, { dir: 'up' | 'down'; until: number }>,
  }),
  getters: {
    unackedCount(state): number {
      return state.alerts.filter(a => !a.acked && a.category !== 'observe').length;
    },
    riskAlerts(state): any[] { return state.alerts.filter(a => a.category !== 'observe'); },
    positions(state): QuoteRow[] { return state.rows.filter(r => r.held); },
    groups(state): { name: string; count: number }[] {
      const m = new Map<string, number>();
      for (const r of state.rows) m.set(r.groupName || '默认', (m.get(r.groupName || '默认') || 0) + 1);
      return [...m.entries()].map(([name, count]) => ({ name, count }));
    },
    byCode(state): Record<string, QuoteRow> {
      const m: Record<string, QuoteRow> = {};
      for (const r of state.rows) m[r.code] = r;
      return m;
    },
  },
  actions: {
    applySnapshot(watch: any) {
      if (!watch) return;
      this.rows = (watch.quotes || []).map((r: QuoteRow) => ({ ...r }));
      this.syncPriceMap();
      if (watch.alerts) {
        this.alerts = watch.alerts.filter((a: any) => a.category !== 'observe').slice(0, 300);
        const obs = watch.alerts.filter((a: any) => a.category === 'observe').slice(0, 200);
        for (const a of obs) this.pushObserve(a);
      }
      if (watch.phase) this.phase = watch.phase;
      if (watch.label) this.label = watch.label;
      this.inSession = !!watch.inSession;
      if (watch.date) this.date = watch.date;
      this.paused = !!watch.paused;
      if (watch.status) { this.tickNo = watch.status.tickNo || this.tickNo; this.lastTickAt = watch.status.lastTickAt || this.lastTickAt; this.source = watch.status.lastSource || this.source; this.poller = watch.status; }
    },
    syncPriceMap() {
      const m: Record<string, number> = {};
      for (const r of this.rows) if (r.price != null) m[r.code] = Number(r.price);
      this.priceMap = m;
    },
    applyTick(payload: any) {
      if (!payload) return;
      const now = payload.ts || Date.now();
      const prev = this.priceMap;
      const flash: Record<string, { dir: 'up' | 'down'; until: number }> = { ...this.flashMap };
      const nextMap: Record<string, number> = { ...prev };
      for (const r of payload.quotes || []) {
        if (r.price != null) {
          const old = prev[r.code];
          if (old != null && Number(r.price) !== old) {
            flash[r.code] = { dir: Number(r.price) > old ? 'up' : 'down', until: now + 400 };
          }
          nextMap[r.code] = Number(r.price);
        }
      }
      this.rows = (payload.quotes || []).map((r: QuoteRow) => ({
        ...r,
        flash: flash[r.code] && flash[r.code].until > now ? flash[r.code].dir : null,
      }));
      this.priceMap = nextMap;
      this.flashMap = flash;
      this.tickNo = payload.tick || this.tickNo + 1;
      this.lastTickAt = now;
      this.lastPayloadTs = now;
      this.phase = payload.phase || this.phase;
      this.label = payload.label || this.label;
      this.inSession = !!payload.inSession;
      if (payload.date) this.date = payload.date;
      if (payload.source) this.source = payload.source;
      for (const a of payload.alerts || []) this.addAlert(a);
      for (const s of payload.observeSignals || []) this.pushObserve({ ...s, category: 'observe', level: 'observe', ts: s.ts || now });
      window.setTimeout(() => this.clearFlash(now), 420);
    },
    clearFlash(_ts: number) {
      const cur = this.flashMap as Record<string, { dir: 'up' | 'down'; until: number }>;
      const now = Date.now();
      if (cur && Object.values(cur).some(f => f.until <= now)) {
        const next: Record<string, { dir: 'up' | 'down'; until: number }> = {};
        for (const [k, v] of Object.entries(cur)) if (v.until > now) next[k] = v;
        this.flashMap = next;
        this.rows = this.rows.map(r => ({ ...r, flash: next[r.code] ? next[r.code].dir : null }));
      }
    },
    addAlert(a: any) {
      if (!a || !a.id) return;
      if (this.alerts.some(x => x.id === a.id)) return;
      if (a.category === 'observe') {
        this.pushObserve(a);
        return;
      }
      this.alerts.unshift(a);
      if (this.alerts.length > 400) this.alerts.length = 400;
      import('./app').then(({ useAppStore }) => {
        const app = useAppStore();
        const sticky = a.level === 'critical' || a.level === 'warn';
        app.toast({
          level: a.level === 'critical' ? 'critical' : a.level === 'warn' ? 'warn' : 'info',
          title: `${alertLevelLabel(a.level)} · ${a.name || a.code} ${alertKindLabel(a.kind)}`,
          message: a.message,
          sticky,
          alertId: a.id,
          actionLabel: '确认',
        });
        if (app.settings?.notification?.sound !== false && (a.level === 'critical' || a.level === 'warn')) this.playBeep();
      });
    },
    pushObserve(a: any) {
      if (!a) return;
      const key = a.id || `${a.ts}-${a.code}-${a.kind}`;
      if (this.observeFeed.some(x => (x.id || `${x.ts}-${x.code}-${x.kind}`) === key)) return;
      this.observeFeed.unshift({ ...a, id: key, category: 'observe', level: 'observe' });
      if (this.observeFeed.length > 200) this.observeFeed.length = 200;
    },
    playBeep() {
      try {
        const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
        if (!Ctx) return;
        const ctx = new Ctx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = 880;
        gain.gain.value = 0.04;
        osc.connect(gain); gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.12);
        setTimeout(() => { try { ctx.close(); } catch (e) { /* ignore */ } }, 500);
      } catch (e) { /* ignore */ }
    },
    applyAckEvent(d: any) {
      if (!d) return;
      if (d.id === '*') {
        this.alerts = this.alerts.map(a => (a.acked ? a : { ...a, acked: true }));
        return;
      }
      if (d.id) {
        this.alerts = this.alerts.map(a => (a.id === d.id ? { ...a, acked: d.acked != null ? d.acked : a.acked, snoozedUntil: d.snoozedUntil || a.snoozedUntil } : a));
      }
    },
    markAcked(id: string) {
      this.alerts = this.alerts.map(a => (a.id === id ? { ...a, acked: true } : a));
    },
    updateQuant(code: string, kind: string, payload: any) {
      if (!payload) return;
      if (kind === 'technical_summary') {
        this.rows = this.rows.map(r => r.code === code ? {
          ...r,
          score: payload.score ?? r.score,
          signal: payload.signal ?? r.signal,
          signalGrade: payload.signalGrade ?? r.signalGrade,
          signalLabel: payload.signalLabel ?? r.signalLabel,
          conflicts: payload.conflicts ?? r.conflicts,
          patterns: payload.patterns ?? r.patterns,
        } : r);
      } else if (kind === 'technical_summary-v2') {
        // no-op placeholder
      }
    },
    async loadSnapshot() {
      this.loading = true;
      this.error = '';
      try {
        const snap = await api.get('/watch/snapshot');
        this.applySnapshot(snap);
      } catch (e: any) {
        this.error = e.message || '加载失败';
      } finally { this.loading = false; }
    },
    async loadAlerts() {
      try {
        const res = await api.get('/alerts', { limit: 300 });
        const items = res.items || [];
        const risk = items.filter((a: any) => a.category !== 'observe');
        const obs = items.filter((a: any) => a.category === 'observe');
        for (const a of obs) this.pushObserve(a);
        const merged = new Map<string, any>();
        for (const a of [...risk, ...this.alerts.filter(x => x.category !== 'observe')]) merged.set(a.id, a);
        this.alerts = [...merged.values()].sort((a, b) => b.ts - a.ts).slice(0, 400);
      } catch (e) { /* ignore */ }
    },
    async pause() { try { await api.post('/watch/pause'); this.paused = true; } catch (e: any) { /* ignore */ } },
    async resume() { try { await api.post('/watch/resume'); this.paused = false; } catch (e: any) { /* ignore */ } },
    async refreshNow() {
      try { await api.post('/watch/refresh'); } catch (e: any) { /* ignore */ }
    },
    async reload() {
      try { await api.post('/watch/reload'); await this.loadSnapshot(); } catch (e: any) { /* ignore */ }
    },
  },
});
