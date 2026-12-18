<template>
  <div ref="el" class="chart-canvas" :style="{ height: height + 'px', width: '100%' }"></div>
</template>

<script setup lang="ts">
import { ref, watch, onMounted, nextTick } from 'vue';
import { useAppStore } from '@/stores/app';
import { useEChart } from './useEChart';
import { getChartTokens, baseTooltip } from './theme';

const props = withDefaults(defineProps<{ rows: any[]; height?: number; valueKey?: string; labelKey?: string; nameKey?: string }>(), {
  height: 360, valueKey: 'net', labelKey: 'code', nameKey: 'name',
});
const el = ref<HTMLElement | null>(null);
const { setOption } = useEChart(el);
const app = useAppStore();

function buildOption() {
  const t = getChartTokens();
  const rows = (props.rows || []).filter(r => r && r[props.valueKey] != null).slice().sort((a, b) => a[props.valueKey] - b[props.valueKey]);
  const maxAbs = Math.max(1, ...rows.map(r => Math.abs(Number(r[props.valueKey]) || 0)));
  return {
    animation: false,
    backgroundColor: 'transparent',
    grid: { left: 8, right: 78, top: 8, bottom: 22, containLabel: true },
    xAxis: {
      type: 'value', splitNumber: 4,
      axisLine: { show: false }, axisTick: { show: false },
      axisLabel: {
        color: t.textTertiary, fontSize: 10.5, fontFamily: 'var(--font-mono), monospace',
        formatter: (v: number) => {
          const a = Math.abs(v);
          if (a >= 1e8) return `${(v / 1e8).toFixed(1)}亿`;
          if (a >= 1e4) return `${(v / 1e4).toFixed(0)}万`;
          return String(v);
        },
      },
      splitLine: { lineStyle: { color: t.borderSubtle, width: 1 } },
    },
    yAxis: {
      type: 'category',
      data: rows.map(r => `${r[props.nameKey] || r[props.labelKey]}`),
      axisLine: { show: false }, axisTick: { show: false },
      axisLabel: { color: t.textSecondary, fontSize: 11.5, width: 86, overflow: 'truncate' },
    },
    tooltip: {
      ...baseTooltip(t),
      trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(128,128,128,0.12)' } },
      formatter: (params: any) => {
        const p = Array.isArray(params) ? params[0] : params;
        const r = rows[p.dataIndex];
        if (!r) return '';
        const v = Number(r[props.valueKey]) || 0;
        const cls = v >= 0 ? t.up : t.down;
        return `<div style="font-weight:600;margin-bottom:3px">${r.code || ''} ${r.name || ''}</div>`
          + `<div style="font-family:var(--font-mono),monospace;color:${cls}">主力净流入 ${v >= 0 ? '+' : ''}${(v / 1e8).toFixed(2)}亿</div>`
          + (r.pct != null ? `<div style="font-family:var(--font-mono),monospace;color:${t.textSecondary}">涨跌幅 ${r.pct > 0 ? '+' : ''}${r.pct}%</div>` : '');
      },
    },
    series: [{
      type: 'bar',
      barMaxWidth: 14,
      data: rows.map(r => {
        const v = Number(r[props.valueKey]) || 0;
        return {
          value: v,
          itemStyle: { color: v >= 0 ? t.up : t.down, opacity: 0.82, borderRadius: v >= 0 ? [0, 3, 3, 0] : [3, 0, 0, 3] },
          label: {
            show: true, position: v >= 0 ? 'right' : 'left',
            color: t.textSecondary, fontSize: 10.5, fontFamily: 'var(--font-mono), monospace',
            formatter: () => `${v >= 0 ? '+' : ''}${(v / 1e8).toFixed(2)}亿`,
          },
        };
      }),
      markLine: { silent: true, symbol: 'none', data: [{ xAxis: 0 }], lineStyle: { color: t.borderStrong, width: 1 } },
    }],
  };
}

function render() { if (props.rows && props.rows.length) setOption(buildOption(), { notMerge: true }); }
watch(() => [app.effectiveTheme, app.settings?.display?.colorScheme, app.settings?.display?.density], () => nextTick(() => { render(); }), { flush: 'post' });
onMounted(() => nextTick(render));
watch(() => props.rows, () => nextTick(render), { deep: true });
</script>

<style scoped>
.chart-canvas { width: 100%; }
</style>
