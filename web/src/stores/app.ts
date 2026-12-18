// 全局应用状态：服务状态/设置/WS/Toast/任务
import { defineStore } from 'pinia';
import { api, getToken, setToken } from '@/api/rest';
import { WorkbenchSocket, type WsMessage } from '@/api/ws';
import { useQuotesStore } from './quotes';
import { useMarketStore } from './market';

let socket: WorkbenchSocket | null = null;
let initPromise: Promise<void> | null = null;
let statusTimer: number | null = null;

export interface ToastItem {
  id: string;
  level: 'critical' | 'warn' | 'info' | 'observe' | 'success' | 'error';
  title: string;
  message?: string;
  sticky?: boolean;
  alertId?: string;
  actionLabel?: string;
  actionTo?: string;
  ts: number;
}

export const useAppStore = defineStore('app', {
  state: () => ({
    status: null as any,
    settings: null as any,
    wsState: 'disconnected' as 'disconnected' | 'connecting' | 'connected',
    effectiveTheme: 'dark' as 'dark' | 'light',
    wsReconnectCount: 0,
    authRequired: false,
    authenticated: true,
    loginError: '',
    toasts: [] as ToastItem[],
    jobs: [] as any[],
    sidebarCollapsed: false,
    commandOpen: false,
    searchOpen: false,
    ready: false,
    lastAuthEvent: 0,
  }),
  getters: {
    phase(state): string { return state.status?.clock?.phase || ''; },
    phaseLabel(state): string { return state.status?.clock?.label || '—'; },
    bridgeOnline(state): boolean { return !!state.status?.bridge?.online; },
    dataSourceLabel(state): string {
      if (state.status?.bridge?.online) return 'Bridge 在线';
      if (state.status?.dataSource?.lastSource === 'direct') return '直连降级';
      if (state.status?.dataSource?.lastError) return '数据源异常';
      return 'Bridge 离线 · 直连';
    },
    unackedCount(state): number { return useQuotesStore().unackedCount; },
  },
  actions: {
    applyAppearance() {
      const d = this.settings?.display || {};
      const root = document.documentElement;
      let theme = d.theme || 'dark';
      if (theme === 'system') {
        theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
      }
      root.setAttribute('data-theme', theme);
      root.setAttribute('data-color', d.colorScheme || 'cn');
      root.setAttribute('data-density', d.density || 'compact');
      this.effectiveTheme = theme === 'light' ? 'light' : 'dark';
    },
    async loadSettings() {
      try {
        this.settings = await api.get('/settings');
        this.applyAppearance();
      } catch (e) { /* ignore */ }
    },
    async updateSettings(patch: any) {
      this.settings = await api.patch('/settings', patch);
      this.applyAppearance();
      return this.settings;
    },
    async resetSettings(section?: string) {
      this.settings = await api.post('/settings/reset', section ? { section } : {});
      this.applyAppearance();
      return this.settings;
    },
    async refreshStatus() {
      try {
        this.status = await api.get('/status');
        this.authRequired = !!this.status.authRequired;
      } catch (e: any) {
        if (e.status === 401) this.authenticated = false;
      }
      return this.status;
    },
    async init() {
      if (initPromise) return initPromise;
      initPromise = (async () => {
        try {
          const me = await api.get('/auth/me').catch((e: any) => {
            if (e.status === 401) { this.authenticated = false; this.authRequired = true; return null; }
            return null;
          });
          if (me) { this.authRequired = !!me.required; this.authenticated = true; }
          if (!this.authenticated) return;
          await Promise.all([this.loadSettings(), this.refreshStatus()]);
          this.ready = true;
          this.connectWs();
          try { this.jobs = (await api.get('/jobs')) || []; } catch (e) { /* ignore */ }
          if (statusTimer) clearInterval(statusTimer);
          statusTimer = window.setInterval(() => { this.refreshStatus(); }, 10000);
        } catch (e) { /* ignore */ }
      })();
      try { await initPromise; } finally { initPromise = null; }
    },
    async login(token: string) {
      this.loginError = '';
      try {
        const r = await api.post('/auth/login', { token });
        setToken(r.token || token);
        this.authenticated = true;
        this.authRequired = !!r.required;
        this.ready = false;
        await this.init();
        return true;
      } catch (e: any) {
        this.loginError = e.message || 'Token 不正确';
        return false;
      }
    },
    handleAuthRequired() {
      this.authenticated = false;
      this.ready = false;
      if (statusTimer) { clearInterval(statusTimer); statusTimer = null; }
      if (socket) { socket.onStateChange = null; socket.disconnect(); socket = null; }
      this.wsState = 'disconnected';
    },
    connectWs() {
      if (socket) { socket.onStateChange = null; socket.disconnect(); socket = null; }
      socket = new WorkbenchSocket(getToken);
      socket.onStateChange = s => {
        this.wsState = s as any;
        if (s === 'disconnected') this.wsReconnectCount++;
      };
      socket.onAny((msg: WsMessage) => this.handleWs(msg));
      socket.connect();
    },
    handleWs(msg: WsMessage) {
      const quotes = useQuotesStore();
      const market = useMarketStore();
      if (msg.type === 'snapshot') {
        const d = msg.data || {};
        if (d.settings) { this.settings = d.settings; this.applyAppearance(); }
        if (d.jobs) this.jobs = d.jobs;
        if (d.poller) quotes.poller = d.poller;
        if (d.watch) quotes.applySnapshot(d.watch);
        if (d.market) market.applySnapshots(d.market);
      } else if (msg.type === 'quotes') {
        quotes.applyTick(msg.data);
      } else if (msg.type === 'alert') {
        quotes.addAlert(msg.alert);
      } else if (msg.type === 'alert_ack') {
        quotes.applyAckEvent(msg.data);
        if (msg.data && msg.data.id) this.dismissAlertToast(msg.data.id);
      } else if (msg.type === 'status') {
        if (this.status) {
          this.status.watch = { ...(this.status.watch || {}), ...msg.status };
          this.status.poller = msg.status;
        }
        quotes.paused = !!msg.status?.paused;
      } else if (msg.type === 'market') {
        market.applyWs(msg.kind, msg.payload);
      } else if (msg.type === 'quant') {
        if (msg.code && msg.payload) quotes.updateQuant(msg.code, msg.kind, msg.payload);
      } else if (msg.type === 'job') {
        this.handleJobEvent(msg.job);
      }
    },
    handleJobEvent(j: any) {
      if (!j || !j.job) return;
      const idx = this.jobs.findIndex(x => x.name === j.job);
      if (idx >= 0) {
        const cur = { ...this.jobs[idx] };
        if (j.status === 'running') { cur.running = true; cur.startedAt = j.startedAt; }
        else {
          cur.running = false;
          cur.lastError = j.error || null;
          cur.lastRun = { status: j.status, finishedAt: Date.now(), durationMs: j.durationMs, error: j.error || null };
        }
        this.jobs.splice(idx, 1, cur);
      }
      if (j.error && j.status === 'error') {
        this.toast({ level: 'warn', title: `后台任务失败：${j.job}`, message: j.error });
      }
    },
    toast(input: Partial<ToastItem> & { title: string; level?: ToastItem['level'] }) {
      const id = input.id || `t-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const t: ToastItem = {
        id, level: input.level || 'info', title: input.title, message: input.message,
        sticky: input.sticky, alertId: input.alertId, actionLabel: input.actionLabel,
        actionTo: input.actionTo, ts: Date.now(),
      };
      this.toasts.push(t);
      if (!t.sticky) {
        const timeout = t.level === 'success' ? 3000 : 6000;
        window.setTimeout(() => this.dismissToast(id), timeout);
      }
      if (this.toasts.length > 4) this.toasts.splice(0, this.toasts.length - 4);
      return id;
    },
    dismissToast(id: string) { this.toasts = this.toasts.filter(t => t.id !== id); },
    dismissAlertToast(alertId: string) { this.toasts = this.toasts.filter(t => t.alertId !== alertId); },
    async ackAlert(id: string) {
      try {
        await api.post(`/alerts/${encodeURIComponent(id)}/ack`);
        useQuotesStore().markAcked(id);
        this.dismissAlertToast(id);
      } catch (e: any) { this.toast({ level: 'warn', title: '确认失败', message: e.message }); }
    },
    async refreshJobs() {
      try { this.jobs = await api.get('/jobs'); } catch (e) { /* ignore */ }
    },
  },
});
