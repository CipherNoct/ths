<template>
  <div class="market-strip" role="region" aria-label="市场概览">
    <template v-if="market.market">
      <div v-for="idx in market.market.indices || []" :key="idx.code" class="strip-item" @click="go" :title="`${idx.name} ${idx.price ?? '—'}`">
        <span class="name">{{ shortName(idx.name) }}</span>
        <span class="px" :class="tone(idx.pct)">{{ fmtPrice(idx.price) }}</span>
        <span class="mono" :class="tone(idx.pct)">{{ fmtPct(idx.pct) }}</span>
      </div>
      <div class="strip-sep"></div>
      <div class="strip-item" @click="go" title="沪深合计涨跌家数（不含创业板重复计）">
        <span class="name">涨/跌</span>
        <span class="mono up">{{ market.market.market?.totalUp ?? '—' }}</span>
        <span class="tertiary">/</span>
        <span class="mono down">{{ market.market.market?.totalDown ?? '—' }}</span>
      </div>
      <div class="strip-item" @click="go" title="市场温度">
        <span class="name">情绪</span>
        <span :class="moodTone">{{ market.mood }}</span>
      </div>
      <div class="strip-sep hide-mobile"></div>
      <div class="strip-item hide-mobile" @click="go" title="环境仓位系数">
        <span class="name">仓位系数</span>
        <span class="mono">{{ market.environment?.factor ? market.environment.factor.factor.toFixed(1) : '—' }}</span>
        <span v-if="market.environment?.factor" class="badge" :class="market.environment.factor.level === '防守' ? 'warn' : market.environment.factor.level === '进攻' ? 'success' : ''">{{ market.environment.factor.level }}</span>
      </div>
      <div class="spacer"></div>
      <span class="tertiary hide-mobile">{{ market.market.market?.updateTime || '' }} · 数据来自同花顺</span>
    </template>
    <template v-else>
      <div class="strip-item muted" @click="go"><span class="skeleton" style="width:360px;height:12px;display:inline-block"></span></div>
      <span v-if="market.error" class="tertiary">{{ market.error }}</span>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useMarketStore } from '@/stores/market';
import { fmtPrice, fmtPct, tone } from '@/composables/useFormat';

const market = useMarketStore();
const router = useRouter();
const moodTone = computed(() => /普跌|跌多/.test(market.mood) ? 'down' : /普涨|涨多/.test(market.mood) ? 'up' : 'flat');
function shortName(n: string) { return String(n || '').replace('指数', '').replace('深证成指', '深成').replace('创业板指', '创业板'); }
function go() { router.push('/market'); }
onMounted(() => { if (!market.market) market.loadAll().catch(() => {}); });
</script>
