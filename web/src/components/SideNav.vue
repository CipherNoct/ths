<template>
  <nav class="sidenav" :class="{ collapsed: app.sidebarCollapsed }" aria-label="主导航">
    <div class="side-brand">
      <div class="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 16l5-6 4 3 7-9" /></svg>
      </div>
      <div v-if="!app.sidebarCollapsed" class="brand-text">
        <div class="brand-name">thsWorkbench</div>
        <div class="brand-sub">同花顺 · 实时监控与量化</div>
      </div>
      <button v-if="!app.sidebarCollapsed" class="collapse-btn" title="收起导航" @click="app.sidebarCollapsed = true">
        <PanelLeftClose :size="15" />
      </button>
      <button v-else class="collapse-btn" title="展开导航" @click="app.sidebarCollapsed = false">
        <PanelLeftOpen :size="15" />
      </button>
    </div>

    <div class="nav-scroll">
      <div v-for="sec in sections" :key="sec.label" class="nav-section-wrap">
        <div v-if="!app.sidebarCollapsed" class="nav-section">{{ sec.label }}</div>
        <router-link v-for="item in sec.items" :key="item.to" :to="item.to" class="nav-item" :title="item.label">
          <component :is="item.icon" :size="16" />
          <span class="nav-label">{{ item.label }}</span>
          <span v-if="item.badge && badgeCount > 0" class="nav-badge">{{ badgeCount > 99 ? '99+' : badgeCount }}</span>
        </router-link>
      </div>
    </div>

    <div v-if="!app.sidebarCollapsed" class="side-market">
      <div class="side-sec-head">
        <span>市场脉搏</span>
        <router-link to="/market" class="side-link">行情 →</router-link>
      </div>
      <div v-if="market.market" class="side-indices">
        <div v-for="idx in market.market.indices || []" :key="idx.code" class="side-idx" @click="go('/market')">
          <span class="side-idx-name">{{ shortName(idx.name) }}</span>
          <Sparkline v-if="sparkOf(idx.code)?.length" :values="sparkOf(idx.code)" :prev-close="idx.prevClose" :width="44" :height="16" />
          <span class="side-idx-val mono" :class="tone(idx.pct)">{{ fmtPrice(idx.price) }}</span>
          <span class="side-idx-pct mono" :class="tone(idx.pct)">{{ fmtPct(idx.pct) }}</span>
        </div>
      </div>
      <div v-else class="side-skeleton"><div class="skeleton" style="height:12px"></div><div class="skeleton" style="height:12px;width:70%"></div></div>
      <div v-if="market.market" class="side-breadth">
        <div class="breadth-line">
          <span class="up">涨 {{ market.market.market?.totalUp ?? '—' }}</span>
          <span class="down">跌 {{ market.market.market?.totalDown ?? '—' }}</span>
          <span class="side-mood">{{ market.mood }}</span>
        </div>
        <div class="breadth-mini"><i class="up" :style="{ width: breadth.up + '%' }"></i><i class="down" :style="{ width: breadth.down + '%' }"></i></div>
      </div>
      <div v-if="market.environment?.factor" class="side-env">
        <span class="side-env-label">环境仓位</span>
        <span class="badge" :class="envBadge">{{ market.environment.factor.level }}</span>
        <span class="mono side-env-factor">{{ market.environment.factor.factor.toFixed(1) }}×</span>
      </div>
    </div>

    <div class="side-status">
      <div class="side-status-row" :title="bridgeTitle">
        <span class="dot" :class="app.bridgeOnline ? 'ok' : 'warn'"></span>
        <span v-if="!app.sidebarCollapsed">{{ app.dataSourceLabel }}</span>
      </div>
      <div class="side-status-row">
        <span class="dot" :class="app.wsState === 'connected' ? 'ok' : 'warn'"></span>
        <span v-if="!app.sidebarCollapsed">{{ app.wsState === 'connected' ? '实时连接' : '连接中断' }}</span>
      </div>
      <div class="side-status-row" v-if="!app.sidebarCollapsed">
        <Clock :size="12" />
        <span>{{ app.phaseLabel }}</span>
        <span class="mono muted" style="margin-left:auto">{{ bjTime }}</span>
      </div>
    </div>
  </nav>
</template>

<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount } from 'vue';
import { useRouter } from 'vue-router';
import { Activity, Bell, TrendingUp, Briefcase, Radar, FlaskConical, Settings, PanelLeftClose, PanelLeftOpen, Clock } from 'lucide-vue-next';
import Sparkline from '@/components/Sparkline.vue';
import { useAppStore } from '@/stores/app';
import { useQuotesStore } from '@/stores/quotes';
import { useMarketStore } from '@/stores/market';
import { fmtPrice, fmtPct, tone } from '@/composables/useFormat';
import { toBeijingClock } from '@/composables/bjtime';

const app = useAppStore();
const quotes = useQuotesStore();
const market = useMarketStore();
const router = useRouter();
const sections = [
  { label: '工作台', items: [
    { to: '/monitor', label: '监控台', icon: Activity },
    { to: '/alerts', label: '告警复盘', icon: Bell, badge: true },
  ] },
  { label: '研究', items: [
    { to: '/market', label: '市场情绪', icon: TrendingUp },
    { to: '/portfolio', label: '持仓风控', icon: Briefcase },
    { to: '/scanner', label: '选股扫描', icon: Radar },
    { to: '/backtest', label: '策略回测', icon: FlaskConical },
  ] },
  { label: '系统', items: [
    { to: '/settings', label: '设置与系统', icon: Settings },
  ] },
];
const badgeCount = computed(() => quotes.unackedCount);
const bridgeTitle = computed(() => app.status?.bridge ? `Bridge: ${app.status.bridge.online ? '在线' : '离线'}` : '');
const envBadge = computed(() => {
  const lv = market.environment?.factor?.level;
  return lv === '进攻' ? 'success' : lv === '防守' ? 'warn' : '';
});
function shortName(n: string) { return String(n || '').replace('指数', '').replace('深证成指', '深成').replace('创业板指', '创业板'); }
function sparkOf(code: string): number[] {
  const it = (market.index || []).find((x: any) => x.code === code);
  const bars = it?.barsData || [];
  return bars.slice(-20).map((b: any) => Number(b.close)).filter((v: number) => Number.isFinite(v));
}
const breadth = computed(() => {
  const m = market.market?.market || {};
  const up = Number(m.totalUp) || 0, down = Number(m.totalDown) || 0;
  const total = up + down || 1;
  return { up: (up / total) * 100, down: (down / total) * 100 };
});
function go(path: string) { router.push(path); }
const clock = ref(toBeijingClock());
let timer: number | null = null;
const bjTime = computed(() => `${String(clock.value.hour).padStart(2, '0')}:${String(clock.value.min).padStart(2, '0')}`);
onMounted(() => {
  timer = window.setInterval(() => { clock.value = toBeijingClock(); }, 1000);
  if (!market.market) market.loadAll().then(() => market.loadIndexWithBars());
  else if (!(market.index || []).some((x: any) => x.barsData)) market.loadIndexWithBars();
});
onBeforeUnmount(() => { if (timer) clearInterval(timer); });
</script>
