// 市场/情绪 store
import { defineStore } from 'pinia';
import { api } from '@/api/rest';

export const useMarketStore = defineStore('market', {
  state: () => ({
    market: null as any,
    index: [] as any[],
    sectorsIndustry: [] as any[],
    sectorsConcept: [] as any[],
    fundflow: [] as any[],
    lhb: [] as any[],
    environment: null as any,
    loading: false,
    error: '',
    lastUpdated: 0,
  }),
  getters: {
    mood(state): string { return state.market?.market?.mood || '—'; },
    shIndex(state): any { return (state.market?.indices || []).find((i: any) => i.code === '1A0001') || null; },
    szIndex(state): any { return (state.market?.indices || []).find((i: any) => i.code === '399001') || null; },
    cybIndex(state): any { return (state.market?.indices || []).find((i: any) => i.code === '399006') || null; },
  },
  actions: {
    applySnapshots(map: Record<string, any>) {
      if (!map) return;
      if (map.market) this.market = map.market.payload;
      if (map.index) this.index = map.index.payload?.items || [];
      if (map.environment) this.environment = map.environment.payload;
      if (map.sectors_industry) this.sectorsIndustry = map.sectors_industry.payload?.rows || [];
      if (map.sectors_concept) this.sectorsConcept = map.sectors_concept.payload?.rows || [];
      if (map.fundflow) this.fundflow = map.fundflow.payload?.rows || [];
      this.lastUpdated = Date.now();
    },
    applyWs(kind: string, payload: any) {
      if (!kind) return;
      if (kind === 'market') this.market = payload;
      else if (kind === 'index') this.index = payload?.items || [];
      else if (kind === 'environment') this.environment = payload;
      else if (kind === 'sectors') {
        if (payload?.type === 'concept') this.sectorsConcept = payload.rows || [];
        else this.sectorsIndustry = payload.rows || [];
      } else if (kind === 'fundflow') this.fundflow = payload?.rows || [];
      this.lastUpdated = Date.now();
    },
    async loadAll(opts: { refresh?: boolean } = {}) {
      this.loading = true;
      this.error = '';
      try {
        const [m, idx, env] = await Promise.all([
          api.get('/market', { refresh: opts.refresh ? 1 : undefined }),
          api.get('/index', { refresh: opts.refresh ? 1 : undefined }),
          api.get('/environment', { refresh: opts.refresh ? 1 : undefined }),
        ]);
        this.market = m;
        this.index = idx?.items || [];
        this.environment = env;
        this.lastUpdated = Date.now();
      } catch (e: any) { this.error = e.message || '加载失败'; }
      finally { this.loading = false; }
    },
    async loadIndexWithBars() {
      try {
        const r = await api.get('/index', { includeBars: 1 });
        if (r && Array.isArray(r.items)) this.index = r.items;
      } catch (e) { /* ignore */ }
    },
    async loadSectors(type: 'industry' | 'concept' = 'industry', refreshOrOpts: boolean | { refresh?: boolean; sort?: string } = false, sortOpt = 'pct') {
      const opts = typeof refreshOrOpts === 'object' && refreshOrOpts !== null ? refreshOrOpts : { refresh: !!refreshOrOpts, sort: sortOpt };
      try {
        const r = await api.get('/sectors', { type, top: 50, sort: opts.sort || 'pct', refresh: opts.refresh ? 1 : undefined });
        if (type === 'concept') this.sectorsConcept = r.rows || [];
        else this.sectorsIndustry = r.rows || [];
        return r;
      } catch (e: any) { this.error = e.message; return null; }
    },
    async loadFundflow(top = 30) {
      try {
        const r = await api.get('/fundflow', { top });
        this.fundflow = r.rows || [];
        return r;
      } catch (e: any) { this.error = e.message; return null; }
    },
    async loadLhb(top = 20) {
      try {
        const r = await api.get('/lhb', { top });
        this.lhb = r.rows || [];
        return r;
      } catch (e: any) { this.error = e.message; return null; }
    },
  },
});
