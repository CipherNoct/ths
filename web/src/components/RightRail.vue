<template>
  <aside class="right-rail" aria-label="市场雷达">
    <div class="rail-head-main">
      <span class="rail-title">市场雷达</span>
      <router-link to="/market" class="side-link">完整行情 →</router-link>
    </div>

    <section class="rail-card">
      <div class="rail-head"><span>板块领涨</span><router-link to="/market?view=sectors" class="side-link">全部 →</router-link></div>
      <div v-if="!sectors.length" class="rail-empty"><div class="skeleton" style="height:12px"></div><div class="skeleton" style="height:12px;width:80%;margin-top:8px"></div><div class="skeleton" style="height:12px;width:60%;margin-top:8px"></div></div>
      <div v-for="s in sectors" :key="s.code || s.name" class="rail-row" @click="router.push('/market?view=sectors')">
        <div class="rail-row-main">
          <span class="rail-row-name ellipsis">{{ s.name }}</span>
          <span class="rail-row-sub ellipsis">{{ s.leadName || s.code || '' }}</span>
        </div>
        <div class="rail-bar"><i :class="tone(s.pct)" :style="{ width: barWidth(s.pct, sectorMax) + '%' }"></i></div>
        <span class="mono rail-pct" :class="tone(s.pct)">{{ fmtPct(s.pct) }}</span>
      </div>
    </section>

    <section class="rail-card">
      <div class="rail-head"><span>主力资金流入</span><router-link to="/market?view=fundflow" class="side-link">排行 →</router-link></div>
      <div v-if="!flows.length" class="rail-empty"><div class="skeleton" style="height:12px"></div><div class="skeleton" style="height:12px;width:80%;margin-top:8px"></div></div>
      <div v-for="f in flows" :key="f.code" class="rail-row" :title="`${f.name || f.code} ${f.code}`" @click="router.push(`/stock/${f.code}`)">
        <div class="rail-row-main">
          <span class="rail-row-name ellipsis">{{ f.name || f.code }}</span>
          <span class="rail-row-sub mono">{{ f.code }}</span>
        </div>
        <div class="rail-bar"><i :class="tone(f.net)" :style="{ width: barWidth(f.net, flowMax) + '%' }"></i></div>
        <span class="mono rail-pct" :class="tone(f.net)">{{ fmtAmount(f.net) }}</span>
      </div>
    </section>

    <section class="rail-card">
      <div class="rail-head"><span>自选速览</span><router-link to="/monitor" class="side-link">监控台 →</router-link></div>
      <div v-if="!watchRows.length" class="rail-empty muted" style="font-size:12px">暂无自选股</div>
      <div v-for="r in watchRows" :key="r.code" class="rail-row" :title="`${r.name || r.code} ${r.code}`" @click="router.push(`/stock/${r.code}`)">
        <div class="rail-row-main">
          <span class="rail-row-name ellipsis">{{ r.name || r.code }}</span>
          <span class="rail-row-sub mono">{{ r.code }}</span>
        </div>
        <span class="mono rail-val">{{ fmtPriceFor(r.price, r.code, r.market) }}</span>
        <span class="mono rail-pct" :class="tone(r.pct)">{{ fmtPct(r.pct) }}</span>
      </div>
    </section>

    <section class="rail-card">
      <div class="rail-head"><span>告警动态</span><router-link to="/alerts" class="side-link">全部 →</router-link></div>
      <div v-if="!recentAlerts.length" class="rail-empty muted" style="font-size:12px">今日暂无告警</div>
      <div v-for="a in recentAlerts" :key="a.id || (a.ts + a.code + a.kind)" class="rail-alert" @click="router.push(`/stock/${a.code}`)">
        <div class="row" style="gap:5px">
          <span class="mono tertiary" style="font-size:10.5px">{{ fmtTime(a.ts) }}</span>
          <span class="badge" :class="a.category === 'observe' ? 'observe' : (a.level === 'critical' ? 'critical' : a.level === 'warn' ? 'warn' : 'info')" style="height:18px;font-size:10.5px">{{ alertKindLabel(a.kind) }}</span>
          <span class="rail-row-name ellipsis">{{ a.name || a.code }}</span>
        </div>
        <div class="rail-alert-msg ellipsis">{{ a.message }}</div>
      </div>
    </section>
  </aside>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useMarketStore } from '@/stores/market';
import { useQuotesStore } from '@/stores/quotes';
import { fmtPriceFor, fmtPct, fmtAmount, fmtTime, tone, alertKindLabel } from '@/composables/useFormat';

const market = useMarketStore();
const quotes = useQuotesStore();
const router = useRouter();

const sectors = computed(() => (market.sectorsIndustry || []).slice().filter((s: any) => s.pct != null).sort((a: any, b: any) => b.pct - a.pct).slice(0, 6));
const sectorMax = computed(() => Math.max(0.5, ...sectors.value.map((s: any) => Math.abs(Number(s.pct) || 0))));
const flows = computed(() => (market.fundflow || []).filter((f: any) => f.net != null).slice(0, 6));
const flowMax = computed(() => Math.max(1, ...flows.value.map((f: any) => Math.abs(Number(f.net) || 0))));
const watchRows = computed(() => {
  const rows = quotes.rows.filter(r => !r.isBoard);
  return rows.slice().sort((a, b) => (Number(b.held) - Number(a.held)) || Math.abs(Number(b.pct) || 0) - Math.abs(Number(a.pct) || 0)).slice(0, 6);
});
const recentAlerts = computed(() => {
  const list = [...quotes.observeFeed.slice(0, 10), ...quotes.alerts.slice(0, 30)]
    .sort((a, b) => Number(b.ts || 0) - Number(a.ts || 0));
  return list.slice(0, 5);
});
function barWidth(v: any, max: number): number {
  const n = Math.abs(Number(v) || 0);
  if (!(max > 0)) return 0;
  return Math.max(6, Math.min(100, (n / max) * 100));
}
onMounted(() => {
  if (!market.market) market.loadAll().then(() => market.loadIndexWithBars());
  if (!market.sectorsIndustry.length) market.loadSectors('industry');
  if (!market.fundflow.length) market.loadFundflow(20);
});
</script>
