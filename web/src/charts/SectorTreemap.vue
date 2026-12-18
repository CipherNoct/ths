<template>
  <div ref="el" class="chart-canvas" :style="{ height: height + 'px', width: '100%' }"></div>
</template>

<script setup lang="ts">
import { ref, watch, onMounted, nextTick } from 'vue';
import { useAppStore } from '@/stores/app';
import { useEChart } from './useEChart';
import { getChartTokens, baseTooltip } from './theme';

const props = withDefaults(defineProps<{ rows: any[]; height?: number; metric?: 'pct' | 'netIn' | 'amount' }>(), { height: 340, metric: 'pct' });
const emit = defineEmits<{ (e: 'select', row: any): void }>();
const el = ref<HTMLElement | null>(null);
const { setOption, getInstance } = useEChart(el);
const app = useAppStore();

function hexToRgb(hex: string): [number, number, number] {
  const h = (hex || '').replace('#', '');
  if (h.length === 3) return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
  if (h.length >= 6) return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  return [128, 128, 128];
}
function mix(a: string, b: string, t: number): string {
  const A = hexToRgb(a), B = hexToRgb(b);
  const r = Math.round(A[0] + (B[0] - A[0]) * t);
  const g = Math.round(A[1] + (B[1] - A[1]) * t);
  const bl = Math.round(A[2] + (B[2] - A[2]) * t);
  return `rgb(${r},${g},${bl})`;
}
function luminance(color: string): number {
  const m = color.match(/\d+/g);
  if (!m) return 0.5;
  const [r, g, b] = m.map(Number);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

function buildOption() {
  const t = getChartTokens();
  const rows = (props.rows || []).slice().filter(r => r && r.name);
  const maxAbs = Math.max(1, ...rows.map(r => Math.abs(Number(r.pct) || 0)));
  const data = rows.map(r => {
    const pct = Number(r.pct) || 0;
    const ratio = Math.min(1, Math.abs(pct) / Math.max(maxAbs, 1));
    const base = pct >= 0 ? t.up : t.down;
    const color = mix(t.surface, base, 0.25 + ratio * 0.65);
    return {
      name: r.name,
      value: Math.max(1, Math.abs(Number(r.amount) || 0) || Math.abs(Number(r.netIn) || 0) || 1),
      itemStyle: { color, borderColor: t.surface, borderWidth: 2, gapWidth: 2, borderRadius: 3 },
      raw: r,
      label: { color: luminance(color) > 0.62 ? '#101318' : '#f4f7fb' },
    };
  });
  return {
    animation: false,
    backgroundColor: 'transparent',
    tooltip: {
      ...baseTooltip(t),
      formatter: (info: any) => {
        const r = info.data?.raw;
        if (!r) return '';
        const row = (k: string, v: string) => `<div style="display:flex;justify-content:space-between;gap:16px"><span style="color:${t.textSecondary}">${k}</span><span style="font-family:var(--font-mono),monospace">${v}</span></div>`;
        const cls = Number(r.pct) >= 0 ? t.up : t.down;
        return `<div style="font-weight:600;margin-bottom:4px">${r.name}</div><div style="min-width:170px">`
          + row('涨跌幅', `<span style="color:${cls}">${r.pct != null ? (r.pct > 0 ? '+' : '') + r.pct + '%' : '—'}</span>`)
          + row('净流入', r.netIn != null ? `${r.netIn > 0 ? '+' : ''}${r.netIn}亿` : '—')
          + row('成交额', r.amount != null ? `${r.amount}亿` : '—')
          + row('涨/跌', r.up != null ? `${r.up} / ${r.down}` : '—')
          + (r.leadName ? row('领涨股', `${r.leadName} ${r.leadPct != null ? (r.leadPct > 0 ? '+' : '') + r.leadPct + '%' : ''}`) : '')
          + '</div>';
      },
    },
    series: [{
      type: 'treemap',
      roam: false,
      nodeClick: false,
      breadcrumb: { show: false },
      width: '100%', height: '100%', top: 0, left: 0, right: 0, bottom: 0,
      squareRatio: 1.4,
      label: {
        show: true, fontSize: 12, fontWeight: 500, lineHeight: 16,
        formatter: (p: any) => {
          const r = p.data?.raw;
          if (!r) return p.name;
          return `${r.name}\n${r.pct != null ? (r.pct > 0 ? '+' : '') + r.pct + '%' : ''}`;
        },
      },
      upperLabel: { show: false },
      levels: [{ itemStyle: { borderWidth: 2, borderColor: t.surface, gapWidth: 2 } }],
      data,
    }],
  };
}

function render() {
  if (!props.rows || !props.rows.length) return;
  setOption(buildOption(), { notMerge: true });
  const chart: any = getInstance();
  if (chart) {
    chart.off('click');
    chart.on('click', (p: any) => { if (p?.data?.raw) emit('select', p.data.raw); });
  }
}
watch(() => [app.effectiveTheme, app.settings?.display?.colorScheme, app.settings?.display?.density], () => nextTick(() => { render(); }), { flush: 'post' });
onMounted(() => nextTick(render));
watch(() => [props.rows, props.metric], () => nextTick(render), { deep: true });
</script>

<style scoped>
.chart-canvas { width: 100%; }
</style>
