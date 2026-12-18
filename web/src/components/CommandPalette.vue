<template>
  <Teleport to="body">
    <div v-if="app.commandOpen" class="cmdk-backdrop" @mousedown.self="close">
      <div class="cmdk" role="dialog" aria-label="命令面板">
        <input ref="inputEl" v-model="q" placeholder="输入代码/名称/拼音搜索股票，或跳转页面、执行动作…" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)" @keydown.enter.prevent="selectActive" @keydown.esc="close" />
        <div class="cmdk-list">
          <div v-if="loading" class="cmdk-item muted">搜索中…</div>
          <template v-for="g in grouped" :key="g.label">
            <div class="cmdk-group">{{ g.label }}</div>
            <div v-for="item in g.items" :key="item.id" class="cmdk-item" :class="{ active: activeId === item.id }" @mousedown.prevent="run(item)" @mouseenter="activeId = item.id">
              <component :is="item.icon" v-if="item.icon" :size="14" />
              <span>{{ item.label }}</span>
              <span class="hint">{{ item.hint }}</span>
            </div>
          </template>
          <div v-if="!grouped.length && !loading" class="cmdk-item muted">无匹配结果</div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue';
import { useRouter } from 'vue-router';
import { Activity, Bell, TrendingUp, Briefcase, Radar, FlaskConical, Settings, Search, Pause, Play, RefreshCw, Plus } from 'lucide-vue-next';
import { useAppStore } from '@/stores/app';
import { useQuotesStore } from '@/stores/quotes';
import { api } from '@/api/rest';

const app = useAppStore();
const quotes = useQuotesStore();
const router = useRouter();
const q = ref('');
const activeId = ref('');
const loading = ref(false);
const stocks = ref<any[]>([]);
const inputEl = ref<HTMLInputElement | null>(null);
let searchTimer: number | null = null;
let debounceTimer: number | null = null;
let lastFocus: HTMLElement | null = null;

const navItems = [
  { id: 'nav-monitor', label: '监控台', hint: 'g m', to: '/monitor', icon: Activity },
  { id: 'nav-alerts', label: '告警与复盘', hint: 'g a', to: '/alerts', icon: Bell },
  { id: 'nav-market', label: '市场情绪', hint: 'g k', to: '/market', icon: TrendingUp },
  { id: 'nav-portfolio', label: '持仓风控', hint: 'g p', to: '/portfolio', icon: Briefcase },
  { id: 'nav-scanner', label: '选股扫描', hint: 'g s', to: '/scanner', icon: Radar },
  { id: 'nav-backtest', label: '策略回测', hint: 'g b', to: '/backtest', icon: FlaskConical },
  { id: 'nav-settings', label: '设置与系统', hint: '', to: '/settings', icon: Settings },
];

const actions = computed(() => [
  { id: 'act-pause', label: quotes.paused ? '恢复轮询' : '暂停轮询', hint: 'Space', icon: quotes.paused ? Play : RefreshCw, run: () => quotes.paused ? quotes.resume() : quotes.pause() },
  { id: 'act-refresh', label: '立即刷新行情', hint: 'R', icon: RefreshCw, run: () => quotes.refreshNow() },
  { id: 'act-reload', label: '重载监控池与参照位', hint: '', icon: RefreshCw, run: () => quotes.reload() },
]);

const grouped = computed(() => {
  const query = q.value.trim();
  const out: any[] = [];
  if (query) {
    const matchedNav = navItems.filter(n => n.label.includes(query) || n.label.toLowerCase().includes(query.toLowerCase()));
    for (const n of matchedNav) out.push({ ...n, group: '页面' });
    if (/^\d{6}$/.test(query)) {
      out.push({ id: `open-${query}`, label: `打开 ${query} 详情`, hint: '个股', icon: Search, group: '股票', run: () => router.push(`/stock/${query}`) });
      out.push({ id: `add-${query}`, label: `加入自选 ${query}`, hint: '自选', icon: Plus, group: '动作', run: () => addStock({ code: query, name: '' }) });
    }
    for (const s of stocks.value.slice(0, 8)) {
      out.push({ id: `stock-${s.code}`, label: `${s.code} ${s.name || ''}`, hint: s.spell || s.market || '', icon: Search, group: '股票', run: () => router.push(`/stock/${s.code}`) });
      out.push({ id: `add-${s.code}`, label: `加入自选 ${s.code} ${s.name || ''}`, hint: '动作', icon: Plus, group: '动作', run: () => addStock(s) });
    }
  } else {
    for (const n of navItems) out.push({ ...n, group: '页面' });
  }
  for (const a of actions.value) {
    if (!query || a.label.includes(query)) out.push({ ...a, group: '动作', run: a.run });
  }
  const groups: Record<string, any[]> = {};
  for (const o of out) {
    // 去重：股票结果已存在时不再重复生成 add
    if (!groups[o.group]) groups[o.group] = [];
    if (!groups[o.group].some(x => x.id === o.id)) groups[o.group].push(o);
  }
  return Object.entries(groups).map(([label, items]) => ({ label, items }));
});

const flat = computed(() => grouped.value.flatMap(g => g.items));

function onInput() {
  const query = q.value.trim();
  if (debounceTimer) clearTimeout(debounceTimer);
  if (!query || query.length < 2) { stocks.value = []; return; }
  debounceTimer = window.setTimeout(async () => {
    loading.value = true;
    try {
      const rows = await api.get('/search', { q: query });
      stocks.value = rows || [];
    } catch (e) { stocks.value = []; }
    finally { loading.value = false; }
  }, 260);
}
watch(q, () => { onInput(); nextTick(() => { if (!flat.value.some(i => i.id === activeId.value)) activeId.value = flat.value[0]?.id || ''; }); });

function move(d: number) {
  const list = flat.value;
  if (!list.length) return;
  const i = list.findIndex(x => x.id === activeId.value);
  const ni = (i + d + list.length) % list.length;
  activeId.value = list[ni].id;
  nextTick(() => {
    document.querySelector('.cmdk-item.active')?.scrollIntoView({ block: 'nearest' });
  });
}
function selectActive() {
  const item = flat.value.find(x => x.id === activeId.value) || flat.value[0];
  if (item) run(item);
}
async function addStock(s: any) {
  try {
    await api.post('/watchlist', { code: s.code, name: s.name || undefined });
    app.toast({ level: 'success', title: `已加入自选 ${s.code}${s.name ? ' ' + s.name : ''}` });
    await quotes.reload();
  } catch (e: any) { app.toast({ level: 'warn', title: '加入自选失败', message: e.message }); }
  close();
}
function run(item: any) {
  if (item.to) router.push(item.to);
  else if (item.run) item.run();
  close();
}
function close() { app.commandOpen = false; q.value = ''; stocks.value = []; }
watch(() => app.commandOpen, v => {
  if (v) {
    lastFocus = document.activeElement as HTMLElement | null;
    nextTick(() => inputEl.value?.focus());
  } else if (lastFocus && typeof lastFocus.focus === 'function') {
    try { lastFocus.focus(); } catch (e) { /* ignore */ }
    lastFocus = null;
  }
});
onBeforeUnmount(() => { if (debounceTimer) clearTimeout(debounceTimer); });
</script>
