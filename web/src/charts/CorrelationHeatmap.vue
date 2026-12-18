<template>
  <div ref="el" class="chart-canvas" :style="{ height: height + 'px', width: '100%' }"></div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, nextTick } from 'vue';
import { useAppStore } from '@/stores/app';
import { useEChart } from './useEChart';
import { getChartTokens, baseTooltip } from './theme';

const props = withDefaults(defineProps<{
  codes: string[];
  corr: Record<string, Record<string, number | null>>;
  names?: Record<string, string>;
}>(), { names: () => ({}) });
const el = ref<HTMLElement | null>(null);
const { setOption } = useEChart(el);
const app = useAppStore();
const height = computed(() => {
  const n = (props.codes || []).length;
  return Math.max(280, Math.min(560, 90 + n * 26));
});

function colorFor(v: number, t: any): string {
  // 蓝(负) → 中性表面 → 橙(正)，避免红绿涨跌语义冲突
  if (v == null || !Number.isFinite(v)) return t.inset;
  const neg = [59, 130, 246];
  const pos = [245, 158, 11];
  const mid = t.isDark ? [27, 33, 42] : [241, 243, 246];
  const target = v >= 0 ? pos : neg;
  const ratio = Math.min(1, Math.abs(v));
  const mix = mid.map((c, i) => Math.round(c + (target[i] - c) * ratio * 0.82));
  return `rgb(${mix[0]},${mix[1]},${mix[2]})`;
}

function buildOption() {
  const t = getChartTokens();
  const codes = props.codes || [];
  const data: any[] = [];
  for (let i = 0; i < codes.length; i++) {
    for (let j = 0; j < codes.length; j++) {
      const v = props.corr?.[codes[i]]?.[codes[j]];
      const numV = v == null ? null : Number(v);
      data.push({
        value: [j, i, numV],
        itemStyle: {
          color: colorFor(numV, t),
          borderColor: numV != null && Math.abs(numV) >= 0.7 ? t.textPrimary : t.surface,
          borderWidth: numV != null && Math.abs(numV) >= 0.7 ? 1.5 : 2,
          borderRadius: 2,
        },
        label: { show: codes.length <= 10, color: t.textPrimary, fontSize: 10.5, fontFamily: 'var(--font-mono), monospace', formatter: () => (numV == null ? '—' : numV.toFixed(2)) },
      });
    }
  }
  const labels = codes.map(c => props.names?.[c] ? `${props.names[c]}` : c);
  return {
    animation: false,
    backgroundColor: 'transparent',
    grid: { left: 8, right: 8, top: 8, bottom: 8, containLabel: true },
    xAxis: {
      type: 'category', data: labels, splitArea: { show: false },
      axisLine: { show: false }, axisTick: { show: false },
      axisLabel: { color: t.textSecondary, fontSize: 10.5, interval: 0, width: 54, overflow: 'truncate', rotate: codes.length > 6 ? 30 : 0 },
    },
    yAxis: {
      type: 'category', data: labels, inverse: true, splitArea: { show: false },
      axisLine: { show: false }, axisTick: { show: false },
      axisLabel: { color: t.textSecondary, fontSize: 10.5, interval: 0, width: 54, overflow: 'truncate' },
    },
    tooltip: {
      ...baseTooltip(t),
      formatter: (p: any) => {
        const [j, i, v] = p.value;
        const a = codes[i], b = codes[j];
        const na = props.names?.[a] || a, nb = props.names?.[b] || b;
        const txt = v == null ? '无定义（样本不足/平线）' : Number(v).toFixed(3);
        const warn = v != null && i !== j && Math.abs(v) >= 0.7 ? `<div style="color:${t.warn};margin-top:3px">高相关（|ρ| ≥ 0.7）</div>` : '';
        return `<div style="font-weight:600">${na} × ${nb}</div><div style="font-family:var(--font-mono),monospace;margin-top:2px">相关系数 ρ = ${txt}</div>${warn}`;
      },
    },
    series: [{
      type: 'heatmap', data,
      emphasis: { itemStyle: { borderColor: t.accent, borderWidth: 2 } },
    }],
  };
}

function render() { if (props.codes && props.codes.length) setOption(buildOption(), { notMerge: true }); }
watch(() => [app.effectiveTheme, app.settings?.display?.colorScheme, app.settings?.display?.density], () => nextTick(() => { render(); }), { flush: 'post' });
onMounted(() => nextTick(render));
watch(() => [props.codes, props.corr, props.names], () => nextTick(render), { deep: true });
</script>

<style scoped>
.chart-canvas { width: 100%; }
</style>
