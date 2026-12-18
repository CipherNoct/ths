<template>
  <div v-if="!app.authenticated" class="login-screen">
    <div class="login-card panel">
      <div class="brand" style="margin-bottom:14px"><div class="brand-mark">th</div><span>thsWorkbench</span></div>
      <div class="muted" style="margin-bottom:12px">工作台已启用局域网访问 Token，请输入 config.json 中的 <code class="mono">server.authToken</code>。</div>
      <form @submit.prevent="doLogin">
        <input v-model="tokenInput" class="input" type="password" placeholder="访问 Token" autocomplete="current-password" style="width:100%;height:34px" />
        <div v-if="app.loginError" class="field-error" style="margin-top:6px">{{ app.loginError }}</div>
        <button class="btn btn-primary" type="submit" style="width:100%;margin-top:12px;height:34px" :disabled="logging">{{ logging ? '验证中…' : '进入工作台' }}</button>
      </form>
    </div>
  </div>

  <div v-else class="app-shell">
    <Topbar />
    <div class="compact-strip"><MarketStrip /></div>
    <div class="app-body">
      <SideNav />
      <main class="main" id="main-scroll">
        <div v-if="!app.ready && !quotes.rows.length" class="page">
          <div class="skeleton" style="width:220px;height:24px;margin-bottom:14px"></div>
          <div class="skeleton" style="width:100%;height:320px"></div>
        </div>
        <router-view v-else />
      </main>
      <RightRail v-if="showRail" />
    </div>
    <nav class="mobile-bottom-nav" aria-label="移动端导航">
      <router-link to="/monitor"><Activity :size="18" /><span>监控</span></router-link>
      <router-link to="/alerts"><Bell :size="18" /><span>告警</span><span v-if="quotes.unackedCount > 0" class="mb-badge">{{ quotes.unackedCount > 99 ? '99+' : quotes.unackedCount }}</span></router-link>
      <router-link to="/market"><TrendingUp :size="18" /><span>市场</span></router-link>
      <router-link to="/portfolio"><Briefcase :size="18" /><span>持仓</span></router-link>
      <router-link to="/scanner"><Radar :size="18" /><span>选股</span></router-link>
    </nav>
    <ToastHost />
    <CommandPalette />
    <Modal v-model="helpOpen" title="快捷键" :width="460">
      <div class="stack" style="gap:8px">
        <div v-for="k in shortcuts" :key="k.keys" class="row justify-between">
          <span class="muted">{{ k.desc }}</span>
          <kbd class="mono" style="border:1px solid var(--border-default);padding:1px 6px;border-radius:3px;font-size:11.5px">{{ k.keys }}</kbd>
        </div>
      </div>
    </Modal>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import Topbar from '@/components/Topbar.vue';
import SideNav from '@/components/SideNav.vue';
import MarketStrip from '@/components/MarketStrip.vue';
import RightRail from '@/components/RightRail.vue';
import ToastHost from '@/components/ToastHost.vue';
import CommandPalette from '@/components/CommandPalette.vue';
import Modal from '@/components/Modal.vue';
import { Activity, Bell, TrendingUp, Briefcase, Radar } from 'lucide-vue-next';
import { useAppStore } from '@/stores/app';
import { useQuotesStore } from '@/stores/quotes';
import { useMarketStore } from '@/stores/market';

const app = useAppStore();
const quotes = useQuotesStore();
const market = useMarketStore();
const router = useRouter();
const route = useRoute();
const tokenInput = ref('');
const logging = ref(false);
const helpOpen = ref(false);
const showRail = computed(() => ['monitor', 'alerts'].includes(String(route.name || '')));
const shortcuts = [
  { keys: '⌘/Ctrl + K', desc: '打开命令面板（搜索股票/跳转/动作）' },
  { keys: '/', desc: '聚焦当前页搜索/筛选' },
  { keys: 'g m / a / k / p / s / b', desc: '跳转 监控 / 告警 / 市场 / 持仓 / 扫描 / 回测' },
  { keys: 'Space', desc: '暂停/恢复轮询（非输入状态）' },
  { keys: 'R', desc: '立即刷新行情' },
  { keys: '1–6', desc: '个股详情切换周期（分时/5分/60分/日/周/月）' },
  { keys: 'F', desc: '个股详情图表全屏' },
  { keys: '?', desc: '显示快捷键帮助' },
];

async function doLogin() {
  if (!tokenInput.value.trim()) return;
  logging.value = true;
  await app.login(tokenInput.value.trim());
  logging.value = false;
}

let gPending = false;
let gTimer: number | null = null;
function isTyping(e: KeyboardEvent) {
  const el = e.target as HTMLElement;
  return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
}
function isInteractive(e: KeyboardEvent) {
  const el = e.target as HTMLElement;
  return el && (isTyping(e) || el.tagName === 'BUTTON' || el.tagName === 'A' || el.getAttribute?.('role') === 'button');
}
function overlayOpen() { return !!document.querySelector('.overlay-backdrop, .cmdk-backdrop'); }
function onKeydown(e: KeyboardEvent) {
  if (e.defaultPrevented) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    app.commandOpen = !app.commandOpen;
    return;
  }
  if (isTyping(e)) return;
  if (e.key === 'Escape') { helpOpen.value = false; return; }
  if (overlayOpen()) return;
  if (e.key === '?' || (e.shiftKey && e.key === '/')) { helpOpen.value = !helpOpen.value; return; }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (isInteractive(e)) return;

  if (gPending) {
    gPending = false;
    if (gTimer) clearTimeout(gTimer);
    const map: Record<string, string> = { m: '/monitor', a: '/alerts', k: '/market', p: '/portfolio', s: '/scanner', b: '/backtest' };
    const to = map[e.key.toLowerCase()];
    if (to) { e.preventDefault(); router.push(to); }
    return;
  }
  if (e.key === 'g') {
    gPending = true;
    gTimer = window.setTimeout(() => { gPending = false; }, 800);
    return;
  }
  if (e.key === ' ') {
    if (route.name === 'monitor' || route.name === 'alerts' || route.name === 'market' || route.name === 'portfolio') {
      e.preventDefault();
      if (quotes.paused) quotes.resume(); else quotes.pause();
    }
    return;
  }
  if (e.key.toLowerCase() === 'r' && !e.shiftKey) {
    if (route.name === 'stock') return; // 个股详情页自行处理刷新（避免双重刷新）
    e.preventDefault();
    quotes.refreshNow();
    return;
  }
}

let readyHandled = false;
watch(() => app.ready, ready => {
  if (ready && !readyHandled) {
    readyHandled = true;
    quotes.loadSnapshot();
    quotes.loadAlerts();
    market.loadAll();
  }
});
watch(() => app.authenticated, authed => {
  if (authed && !app.ready) app.init();
});

onMounted(() => {
  if (window.innerWidth < 1024) app.sidebarCollapsed = true;
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('ths-auth-required', () => { app.handleAuthRequired(); });
  const mq = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)');
  if (mq && mq.addEventListener) mq.addEventListener('change', () => { if (app.settings?.display?.theme === 'system') app.applyAppearance(); });
  app.init();
});
onBeforeUnmount(() => { window.removeEventListener('keydown', onKeydown); });
</script>

<style>
.login-screen { height: 100%; display: flex; align-items: center; justify-content: center; background: var(--bg-canvas); }
.login-card { width: 360px; padding: 22px; }
</style>
