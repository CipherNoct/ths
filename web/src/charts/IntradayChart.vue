<template>
  <div class="intraday-wrap">
    <div v-if="activePoint" class="ohlc-bar mono">
      <span class="ohlc-date">{{ activePoint.time }}</span>
      <span>价 <b :class="tone(activePoint.pct)">{{ fmtPrice(activePoint.price, pd) }}</b></span>
      <span :class="tone(activePoint.pct)">{{ fmtPct(activePoint.pct) }}</span>
      <span v-if="activePoint.avgPrice != null" class="muted">均价 <b>{{ fmtPrice(activePoint.avgPrice, pd) }}</b></span>
      <span v-if="activePoint.volume != null" class="muted">量 {{ fmtVolume(activePoint.volume) }}</span>
      <span v-if="activePoint.amount != null" class="muted">额 {{ fmtAmount(activePoint.amount) }}</span>
    </div>
    <div v-if="loading" class="chart-overlay"><div class="skeleton" style="width:82%;height:60%;"></div></div>
    <div v-else-if="error" class="chart-overlay error-inline">{{ error }}</div>
    <div v-else-if="!points || !points.length" class="chart-overlay muted">暂无分时数据</div>
    <div ref="el" class="chart-canvas" :style="{ height: height + 'px' }"></div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { useAppStore } from '@/stores/app';
import { useEChart } from './useEChart';
import { getChartTokens, baseTooltip } from './theme';
import { fmtPrice, fmtPct, fmtVolume, fmtAmount, num, tone } from '@/composables/useFormat';

const props = withDefaults(defineProps<{
  points: any[];
  prevClose?: number | null;
  levels?: { support?: number | null; resistance?: number | null; stop?: number | null };
  priceDigits?: number;
  height?: number;
  loading?: boolean;
  error?: string;
}>(), { prevClose: null, levels: null, priceDigits: 2, height: 320, loading: false, error: '' });

const el = ref<HTMLElement | null>(null);
const { setOption, getInstance } = useEChart(el);
const pd = computed(() => Number(props.priceDigits) || 2);
const app = useAppStore();
const hoverIdx = ref<number | null>(null);

// 交易分钟槽位：09:30–11:30（121）+ 13:00–15:00（121）= 242；若有盘后固定价格交易（至 15:30）动态追加
const BASE_TIMES = (() => {
  const out: string[] = [];
  const pad = (n: number) => String(n).padStart(2, '0');
  for (let m = 9 * 60 + 30; m <= 11 * 60 + 30; m++) out.push(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
  for (let m = 13 * 60; m <= 15 * 60; m++) out.push(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
  return out;
})();
const extraSlots = computed(() => {
  let maxMin = 0;
  for (const p of props.points || []) {
    const m = String(p && p.time || '').match(/^(\d{1,2}):(\d{2})$/);
    if (!m) continue;
    const total = Number(m[1]) * 60 + Number(m[2]);
    if (total > 15 * 60 && total <= 15 * 60 + 30) maxMin = Math.max(maxMin, total);
  }
  const out: string[] = [];
  const pad = (n: number) => String(n).padStart(2, '0');
  for (let m = 15 * 60 + 1; m <= maxMin; m++) out.push(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
  return out;
});
const SLOTS = computed(() => BASE_TIMES.concat(extraSlots.value));
const TIME_TO_IDX = computed(() => {
  const m = new Map<string, number>();
  SLOTS.value.forEach((t, i) => m.set(t, i));
  return m;
});

const mapped = computed(() => {
  const pc = num(props.prevClose) || 0;
  const map = new Map<number, any>();
  const tmap = TIME_TO_IDX.value;
  for (const p of props.points || []) {
    const i = tmap.get(String(p.time));
    if (i == null) continue;
    const price = num(p.price);
    if (price == null || price <= 0) continue;
    map.set(i, {
      time: p.time, idx: i, price, volume: num(p.volume), amount: num(p.amount),
      avgPrice: num(p.avgPrice),
      pct: pc > 0 ? ((price - pc) / pc) * 100 : null,
    });
  }
  return [...map.values()].sort((a, b) => a.idx - b.idx);
});
const activePoint = computed(() => {
  if (!mapped.value.length) return null;
  if (hoverIdx.value != null) return mapped.value.find(p => p.idx === hoverIdx.value) || mapped.value[mapped.value.length - 1];
  return mapped.value[mapped.value.length - 1];
});

function buildOption() {
  const t = getChartTokens();
  const digits = pd.value;
  const pts = mapped.value;
  const pc = num(props.prevClose);
  // 以昨收为中轴对称坐标
  let maxDev = 0;
  let hasPrev = pc != null && pc > 0;
  if (hasPrev) {
    for (const p of pts) {
      maxDev = Math.max(maxDev, Math.abs(p.price - pc));
      if (p.avgPrice != null) maxDev = Math.max(maxDev, Math.abs(p.avgPrice - pc));
    }
    if (props.levels) {
      for (const v of [props.levels.support, props.levels.resistance, props.levels.stop]) {
        const n = num(v);
        if (n != null && n > 0 && Math.abs(n - pc) < pc * 0.25) maxDev = Math.max(maxDev, Math.abs(n - pc));
      }
    }
  } else {
    const prices = pts.map(p => p.price);
    maxDev = prices.length ? (Math.max(...prices) - Math.min(...prices)) / 2 || 0.01 : 0.01;
  }
  maxDev = (maxDev || 0.01) * 1.08;
  const yMin = hasPrev ? pc - maxDev : undefined;
  const yMax = hasPrev ? pc + maxDev : undefined;

  const slots = SLOTS.value;
  const priceData = new Array(slots.length).fill(null);
  const avgData = new Array(slots.length).fill(null);
  const volData: any[] = new Array(slots.length).fill(null);
  let prevP = pc;
  for (const p of pts) {
    priceData[p.idx] = p.price;
    avgData[p.idx] = p.avgPrice != null ? p.avgPrice : null;
    const up = prevP == null ? true : p.price >= prevP;
    volData[p.idx] = { value: p.volume, itemStyle: { color: up ? t.up : t.down, opacity: 0.6 } };
    prevP = p.price;
  }

  const markLineData: any[] = [];
  if (hasPrev) {
    markLineData.push({
      yAxis: pc, name: '昨收', lineStyle: { color: t.textTertiary, type: 'dashed', width: 1 },
      label: { formatter: `昨收 ${pc.toFixed(digits)}`, color: t.textTertiary, position: 'insideEndTop', fontSize: 10 },
    });
  }
  if (props.levels) {
    const add = (v: any, label: string, color: string) => {
      const n = num(v);
      if (n == null || n <= 0) return;
      if (hasPrev && Math.abs(n - pc) > maxDev * 1.2) return;
      markLineData.push({
        yAxis: n, name: label, lineStyle: { color, type: 'dashed', width: 1 },
        label: { formatter: `${label} ${n.toFixed(digits)}`, color, position: 'insideEndTop', fontSize: 10, backgroundColor: t.overlay, padding: [1, 4], borderRadius: 2 },
      });
    };
    add(props.levels.support, '支撑', t.support);
    add(props.levels.resistance, '压力', t.resistance);
    add(props.levels.stop, '止损', t.stop);
  }

  return {
    animation: false,
    backgroundColor: 'transparent',
    grid: [
      { left: 8, right: digits >= 3 ? 76 : 64, top: 20, height: '58%' },
      { left: 8, right: digits >= 3 ? 76 : 64, top: '72%', bottom: 24 },
    ],
    xAxis: [
      {
        type: 'category', gridIndex: 0, data: slots, boundaryGap: false,
        axisLine: { show: false }, axisTick: { show: false }, axisLabel: { show: false },
        splitLine: { show: false }, min: 'dataMin', max: 'dataMax',
        axisPointer: { label: { show: true, backgroundColor: t.overlay, color: t.textPrimary, borderColor: t.borderDefault, borderWidth: 1, fontFamily: 'var(--font-mono), monospace' } },
      },
      {
        type: 'category', gridIndex: 1, data: slots, boundaryGap: false,
        axisLine: { show: false }, axisTick: { show: false },
        axisLabel: {
          color: t.textTertiary, fontSize: 10.5, fontFamily: 'var(--font-mono), monospace', hideOverlap: true,
          interval: (index: number) => [0, 60, 120, 181, 241].includes(index) || (slots.length > 242 && index === slots.length - 1),
          formatter: (val: string, idx: number) => (idx === 120 ? '11:30/13:00' : val),
        },
        splitLine: { show: false },
      },
    ],
    yAxis: [
      {
        type: 'value', gridIndex: 0, scale: !hasPrev, min: yMin, max: yMax, splitNumber: 4, position: 'right',
        axisLine: { show: false }, axisTick: { show: false },
        splitLine: { lineStyle: { color: t.borderSubtle, width: 1 } },
        axisLabel: {
          color: t.textTertiary, fontSize: 10.5, fontFamily: 'var(--font-mono), monospace',
          formatter: (v: number) => {
            if (!hasPrev) return v.toFixed(digits);
            const pct = ((v - pc!) / pc!) * 100;
            return `${v.toFixed(digits)}\n${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`;
          },
        },
      },
      {
        type: 'value', gridIndex: 1, scale: true, splitNumber: 2, position: 'right',
        axisLine: { show: false }, axisTick: { show: false },
        axisLabel: {
          color: t.textTertiary, fontSize: 10,
          formatter: (v: number) => {
            const hands = v / 100;
            if (Math.abs(hands) >= 1e8) return `${(hands / 1e8).toFixed(1)}亿`;
            if (Math.abs(hands) >= 1e4) return `${(hands / 1e4).toFixed(1)}万`;
            return `${hands.toFixed(0)}`;
          },
        },
        splitLine: { lineStyle: { color: t.borderSubtle, width: 1, opacity: 0.5 } },
      },
    ],
    axisPointer: {
      link: [{ xAxisIndex: 'all' }],
      lineStyle: { color: t.borderStrong, type: 'dashed', width: 1 },
      label: { backgroundColor: t.overlay, color: t.textPrimary, borderColor: t.borderDefault, borderWidth: 1 },
    },
    tooltip: {
      ...baseTooltip(t),
      trigger: 'axis',
      axisPointer: { type: 'cross', crossStyle: { color: t.borderStrong } },
      formatter: (params: any) => {
        const arr = Array.isArray(params) ? params : [params];
        const p = arr.find((x: any) => x.seriesName === '价格');
        if (!p) return '';
        const pt = pts.find(x => x.idx === p.dataIndex);
        if (!pt) return '';
        const cls = pt.pct != null && pt.pct > 0 ? t.up : pt.pct != null && pt.pct < 0 ? t.down : t.flat;
        const row = (k: string, v: string) => `<div style="display:flex;justify-content:space-between;gap:16px"><span style="color:${t.textSecondary}">${k}</span><span style="font-family:var(--font-mono),monospace">${v}</span></div>`;
        return `<div style="font-family:var(--font-mono),monospace;font-size:11.5px;color:${t.textSecondary}">${pt.time}</div><div style="margin-top:4px;min-width:140px">`
          + row('价', `<span style="color:${cls}">${fmtPrice(pt.price, digits)}</span>`)
          + row('涨跌', `<span style="color:${cls}">${fmtPct(pt.pct)}</span>`)
          + (pt.avgPrice != null ? row('均价', fmtPrice(pt.avgPrice, digits)) : '')
          + (pt.volume != null ? row('量', fmtVolume(pt.volume)) : '')
          + (pt.amount != null ? row('额', fmtAmount(pt.amount)) : '')
          + '</div>';
      },
    },
    series: [
      {
        name: '价格', type: 'line', xAxisIndex: 0, yAxisIndex: 0, data: priceData,
        showSymbol: false, smooth: false, connectNulls: false,
        lineStyle: { width: 1.4, color: t.accent }, itemStyle: { color: t.accent },
        markLine: { silent: true, symbol: 'none', animation: false, data: markLineData },
        z: 4,
      },
      {
        name: '均价', type: 'line', xAxisIndex: 0, yAxisIndex: 0, data: avgData,
        showSymbol: false, smooth: false, connectNulls: false,
        lineStyle: { width: 1.1, color: t.ma5, type: 'dashed' }, itemStyle: { color: t.ma5 }, z: 3,
      },
      {
        name: '成交量', type: 'bar', xAxisIndex: 1, yAxisIndex: 1, data: volData, barMaxWidth: 3,
        animation: false,
      },
    ],
  };
}

function render() {
  if (props.loading || props.error || !mapped.value.length) return;
  setOption(buildOption(), { notMerge: true, lazyUpdate: false });
  attachHover();
}

let zr: any = null;
let onMove: any = null;
let onOut: any = null;
function attachHover() {
  const chart: any = getInstance();
  if (!chart || zr === chart.getZr()) return;
  zr = chart.getZr();
  onMove = (e: any) => {
    try {
      const pt = chart.convertFromPixel({ xAxisIndex: 0 }, [e.offsetX, e.offsetY]);
      if (pt == null) { hoverIdx.value = null; return; }
      const i = Array.isArray(pt) ? Math.round(pt[0]) : Math.round(pt);
      hoverIdx.value = i >= 0 && i < SLOTS.value.length ? i : null;
    } catch (err) { hoverIdx.value = null; }
  };
  onOut = () => { hoverIdx.value = null; };
  zr.on('mousemove', onMove);
  zr.on('globalout', onOut);
}
function cleanupHover() {
  if (zr && onMove) { try { zr.off('mousemove', onMove); zr.off('globalout', onOut); } catch (e) { /* ignore */ } }
  zr = null; onMove = null; onOut = null;
}

watch(() => [app.effectiveTheme, app.settings?.display?.colorScheme, app.settings?.display?.density], () => nextTick(() => { render(); }), { flush: 'post' });
onMounted(() => nextTick(render));
onBeforeUnmount(cleanupHover);
watch(() => [props.points, props.prevClose, props.levels, props.loading, props.error],
  () => { hoverIdx.value = null; nextTick(render); }, { deep: true });
</script>

<style scoped>
.intraday-wrap { position: relative; }
.chart-canvas { width: 100%; }
.ohlc-bar { position: absolute; top: 2px; left: 10px; z-index: 5; display: flex; gap: 10px; align-items: center; font-size: 11px; color: var(--text-secondary); pointer-events: none; flex-wrap: wrap; max-width: calc(100% - 70px); background: color-mix(in srgb, var(--bg-surface) 82%, transparent); padding: 2px 4px; border-radius: 3px; }
.ohlc-bar b { font-weight: 500; }
.ohlc-date { color: var(--text-tertiary); }
.chart-overlay { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; z-index: 6; background: var(--bg-surface); }
.error-inline { color: var(--risk-critical); font-size: 12px; }
</style>
