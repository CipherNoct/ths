<template>
  <div ref="el" class="chart-canvas" :style="{ height: height + 'px', width: '100%' }"></div>
</template>

<script setup lang="ts">
import { ref, watch, onMounted, nextTick } from 'vue';
import { useAppStore } from '@/stores/app';
import { useEChart } from './useEChart';
import { getChartTokens, baseTooltip, baseAxis } from './theme';

const props = withDefaults(defineProps<{
  equity: number[];
  buyHold?: number[] | null;
  dates?: string[];
  height?: number;
}>(), { buyHold: null, dates: null, height: 320 });

const el = ref<HTMLElement | null>(null);
const { setOption } = useEChart(el);
const app = useAppStore();

function buildOption() {
  const t = getChartTokens();
  const eq = (props.equity || []).map(Number);
  const n = eq.length;
  const dates = props.dates && props.dates.length === n
    ? props.dates
    : Array.from({ length: n }, (_, i) => `#${i + 1}`);
  const pct = eq.map(v => (v - 1) * 100);
  let bhPct: number[] | null = null;
  if (props.buyHold && props.buyHold.length === n) {
    const b0 = props.buyHold[0] || 1;
    bhPct = props.buyHold.map(v => (v / b0 - 1) * 100);
  }
  // 回撤
  let peak = -Infinity;
  const dd = eq.map(v => {
    if (v > peak) peak = v;
    return peak > 0 ? (v / peak - 1) * 100 : 0;
  });

  return {
    animation: false,
    backgroundColor: 'transparent',
    grid: [
      { left: 10, right: 58, top: 14, height: '56%' },
      { left: 10, right: 58, top: '74%', bottom: 24 },
    ],
    xAxis: [
      { type: 'category', gridIndex: 0, data: dates, boundaryGap: false, axisLine: { show: false }, axisTick: { show: false }, axisLabel: { show: false }, splitLine: { show: false } },
      { type: 'category', gridIndex: 1, data: dates, boundaryGap: false, axisLine: { show: false }, axisTick: { show: false }, axisLabel: { color: t.textTertiary, fontSize: 10.5, hideOverlap: true, fontFamily: 'var(--font-mono), monospace' }, splitLine: { show: false } },
    ],
    yAxis: [
      {
        type: 'value', gridIndex: 0, scale: true, position: 'right', splitNumber: 4,
        axisLine: { show: false }, axisTick: { show: false },
        axisLabel: { color: t.textTertiary, fontSize: 10.5, fontFamily: 'var(--font-mono), monospace', formatter: (v: number) => `${v.toFixed(1)}%` },
        splitLine: { lineStyle: { color: t.borderSubtle, width: 1 } },
      },
      {
        type: 'value', gridIndex: 1, max: 0, position: 'right', splitNumber: 2,
        axisLine: { show: false }, axisTick: { show: false },
        axisLabel: { color: t.textTertiary, fontSize: 10.5, fontFamily: 'var(--font-mono), monospace', formatter: (v: number) => `${v.toFixed(1)}%` },
        splitLine: { lineStyle: { color: t.borderSubtle, width: 1, opacity: 0.5 } },
      },
    ],
    axisPointer: { link: [{ xAxisIndex: 'all' }], lineStyle: { color: t.borderStrong, type: 'dashed', width: 1 } },
    tooltip: {
      ...baseTooltip(t),
      trigger: 'axis',
      axisPointer: { type: 'cross', crossStyle: { color: t.borderStrong } },
      formatter: (params: any) => {
        const arr = Array.isArray(params) ? params : [params];
        const p = arr[0];
        if (!p) return '';
        const i = p.dataIndex;
        const cls = pct[i] >= 0 ? t.up : t.down;
        const row = (k: string, v: string, color?: string) => `<div style="display:flex;justify-content:space-between;gap:16px"><span style="color:${t.textSecondary}">${k}</span><span style="font-family:var(--font-mono),monospace;${color ? 'color:' + color : ''}">${v}</span></div>`;
        return `<div style="font-family:var(--font-mono),monospace;font-size:11.5px;color:${t.textSecondary}">${dates[i] || ''}</div><div style="margin-top:4px;min-width:150px">`
          + row('策略收益', `${pct[i] >= 0 ? '+' : ''}${pct[i].toFixed(2)}%`, cls)
          + (bhPct ? row('买入持有', `${bhPct[i] >= 0 ? '+' : ''}${bhPct[i].toFixed(2)}%`) : '')
          + row('回撤', `${dd[i].toFixed(2)}%`, t.down)
          + '</div>';
      },
    },
    series: [
      {
        name: '策略收益', type: 'line', xAxisIndex: 0, yAxisIndex: 0, data: pct,
        showSymbol: false, smooth: false, connectNulls: false,
        lineStyle: { width: 1.8, color: t.accent }, itemStyle: { color: t.accent },
        areaStyle: { color: t.accent, opacity: 0.06 }, z: 4,
      },
      ...(bhPct ? [{
        name: '买入持有', type: 'line', xAxisIndex: 0, yAxisIndex: 0, data: bhPct,
        showSymbol: false, smooth: false, connectNulls: false,
        lineStyle: { width: 1.2, color: t.textTertiary, type: 'dashed' }, itemStyle: { color: t.textTertiary }, z: 3,
      }] : []),
      {
        name: '回撤', type: 'line', xAxisIndex: 1, yAxisIndex: 1, data: dd,
        showSymbol: false, smooth: false, connectNulls: false,
        lineStyle: { width: 1, color: t.down }, itemStyle: { color: t.down },
        areaStyle: { color: t.down, opacity: 0.16 }, z: 3,
      },
    ],
  };
}

function render() { if (props.equity && props.equity.length) setOption(buildOption(), { notMerge: true }); }
watch(() => [app.effectiveTheme, app.settings?.display?.colorScheme, app.settings?.display?.density], () => nextTick(() => { render(); }), { flush: 'post' });
onMounted(() => nextTick(render));
watch(() => [props.equity, props.buyHold, props.dates], () => nextTick(render), { deep: true });
</script>

<style scoped>
.chart-canvas { width: 100%; }
</style>
