<template>
  <header class="topbar">
    <div class="topbar-brand-mobile brand" title="thsWorkbench">
      <div class="brand-mark">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 16l5-6 4 3 7-9" /></svg>
      </div>
      <span>thsWorkbench</span>
    </div>
    <button class="search-trigger" @click="app.commandOpen = true" aria-label="搜索股票或命令">
      <Search :size="15" />
      <span>搜索股票、代码或命令</span>
      <kbd>⌘K</kbd>
    </button>
    <div class="spacer"></div>

    <div class="status-pill phase-pill" :title="phaseLabel">
      <span class="dot" :class="inSession ? 'ok pulse' : (phase === 'post' || phase === 'weekend' || phase === 'lunch' ? '' : 'warn')"></span>
      <span class="phase-label">{{ phaseLabel }}</span>
      <span class="mono muted">{{ bjClock }}</span>
    </div>

    <div class="status-pill hide-mobile" :title="bridgeTitle">
      <span class="dot" :class="app.bridgeOnline ? 'ok' : 'warn'"></span>
      <span>{{ app.dataSourceLabel }}</span>
    </div>

    <div class="status-pill hide-mobile" :title="wsTitle">
      <component :is="wsIcon" :size="12" />
      <span>{{ wsLabel }}</span>
    </div>

    <div class="topbar-actions">
      <button class="icon-btn topbar-secondary" :class="{ active: quotes.paused }" :title="quotes.paused ? '恢复轮询 (Space)' : '暂停轮询 (Space)'" @click="togglePause">
        <component :is="quotes.paused ? Play : Pause" :size="15" />
      </button>
      <button class="icon-btn topbar-secondary" title="立即刷新 (R)" @click="refreshNow"><RefreshCw :size="15" /></button>
      <router-link to="/alerts" class="icon-btn" title="告警中心">
        <Bell :size="15" />
        <span v-if="quotes.unackedCount > 0" class="badge-count">{{ quotes.unackedCount > 99 ? '99+' : quotes.unackedCount }}</span>
      </router-link>
      <button class="icon-btn" :title="isDark ? '切换浅色主题' : '切换深色主题'" @click="toggleTheme">
        <component :is="isDark ? Sun : Moon" :size="15" />
      </button>
      <router-link to="/settings" class="icon-btn" title="设置"><Settings :size="15" /></router-link>
    </div>
  </header>
</template>

<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount } from 'vue';
import { Search, Pause, Play, RefreshCw, Bell, Sun, Moon, Settings, Wifi, WifiOff } from 'lucide-vue-next';
import { useAppStore } from '@/stores/app';
import { useQuotesStore } from '@/stores/quotes';
import { toBeijingClock } from '@/composables/bjtime';

const app = useAppStore();
const quotes = useQuotesStore();
const clock = ref(toBeijingClock());
let timer: number | null = null;
onMounted(() => { timer = window.setInterval(() => { clock.value = toBeijingClock(); }, 1000); });
onBeforeUnmount(() => { if (timer) clearInterval(timer); });
const bjClock = computed(() => `${String(clock.value.hour).padStart(2, '0')}:${String(clock.value.min).padStart(2, '0')}:${String(clock.value.sec).padStart(2, '0')}`);
const phase = computed(() => app.phase || '');
const phaseLabel = computed(() => app.phaseLabel);
const inSession = computed(() => !!app.status?.clock?.inSession);
const wsLabel = computed(() => app.wsState === 'connected' ? '实时连接' : app.wsState === 'connecting' ? '连接中' : '已断开');
const wsIcon = computed(() => app.wsState === 'connected' ? Wifi : WifiOff);
const wsTitle = computed(() => app.wsState === 'connected' ? 'WebSocket 已连接' : `WebSocket ${wsLabel.value}`);
const bridgeTitle = computed(() => app.status?.bridge ? `Bridge: ${app.status.bridge.online ? '在线 ' + (app.status.bridge.connections || 0) + ' 连接' : (app.status.bridge.error || '离线')}` : '');
const isDark = computed(() => app.effectiveTheme === 'dark');
function togglePause() { if (quotes.paused) quotes.resume(); else quotes.pause(); }
function refreshNow() { quotes.refreshNow(); }
async function toggleTheme() {
  const cur = app.settings?.display || {};
  const next = isDark.value ? 'light' : 'dark';
  try { await app.updateSettings({ display: { ...cur, theme: next } }); } catch (e) { /* ignore */ }
}
</script>
