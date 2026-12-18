<template>
  <div class="kline-wrap">
    <div v-if="activeBar" class="ohlc-bar mono">
      <span class="ohlc-date">{{ activeBar.date }}</span>
      <span>开 <b :class="toneOf(activeBar.open, prevBarClose)">{{ fmtPrice(activeBar.open, pd) }}</b></span>
      <span>高 <b :class="toneOf(activeBar.high, prevBarClose)">{{ fmtPrice(activeBar.high, pd) }}</b></span>
      <span>低 <b :class="toneOf(activeBar.low, prevBarClose)">{{ fmtPrice(activeBar.low, pd) }}</b></span>
      <span>收 <b :class="toneOf(activeBar.close, prevBarClose)">{{ fmtPrice(activeBar.close, pd) }}</b></span>
      <span :class="barPctTone"> {{ fmtPct(barPct) }}</span>
      <span v-if="activeBar.volume != null" class="muted">量 {{ fmtVolume(activeBar.volume) }}</span>
      <span v-if="activeBar.amount != null" class="muted">额 {{ fmtAmount(activeBar.amount) }}</span>
      <span v-if="maAtActive" class="muted">MA5 {{ fmtPrice(maAtActive.ma5, pd) }} · MA20 {{ fmtPrice(maAtActive.ma20, pd) }}</span>
    </div>
    <div v-if="loading" class="chart-overlay"><div class="skeleton" style="width:82%;height:60%;"></div></div>
    <div v-else-if="error" class="chart-overlay error-inline">
      <span>{{ error }}</span>
    </div>
    <div v-else-if="!bars || !bars.length" class="chart-overlay muted">暂无 K 线数据</div>
    <div ref="el" class="chart-canvas" :style="{ height: height + 'px' }"></div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { useAppStore } from '@/stores/app';
import { useEChart } from './useEChart';
import { getChartTokens, baseTooltip, baseAxis } from './theme';
import { fmtPrice, fmtPct, fmtVolume, fmtAmount, tone } from '@/composables/useFormat';

const props = withDefaults(defineProps<{
  bars: any[];
  analysis?: any;
  levels?: { support?: number | null; resistance?: number | null; stop?: number | null };
  subIndicator?: 'volume' | 'macd' | 'kdj' | 'rsi' | 'none';
  showMA?: boolean;
  showBOLL?: boolean;
  showSR?: boolean;
  priceDigits?: number;
  height?: number;
  loading?: boolean;
  error?: string;
  isMinute?: boolean;
}>(), {
  analysis: null, levels: null, subIndicator: 'volume', showMA: true, showBOLL: false, showSR: true,
  priceDigits: 2, height: 460, loading: false, error: '', isMinute: false,
});

const el = ref<HTMLElement | null>(null);
const { setOption, getInstance, resize } = useEChart(el);
const pd = computed(() => Number(props.priceDigits) || 2);
const app = useAppStore();
const hoverIdx = ref<number | null>(null);

const safeBars = computed(() => (props.bars || []).filter(b => b && b.close != null));
const lastIdx = computed(() => Math.max(0, safeBars.value.length - 1));
const idx = computed(() => (hoverIdx.value != null && hoverIdx.value >= 0 && hoverIdx.value < safeBars.value.length ? hoverIdx.value : lastIdx.value));
const activeBar = computed(() => safeBars.value[idx.value] || null);
const prevBarClose = computed(() => {
  const i = idx.value;
  if (i <= 0) return safeBars.value[0]?.open ?? null;
  return safeBars.value[i - 1]?.close ?? null;
});
const barPct = computed(() => {
  const b = activeBar.value;
  if (!b || prevBarClose.value == null || !prevBarClose.value) return null;
  return ((b.close - prevBarClose.value) / prevBarClose.value) * 100;
});
const barPctTone = computed(() => tone(barPct.value));
const maAtActive = computed(() => {
  const a = props.analysis?.ma?.series;
  if (!a) return null;
  const i = idx.value;
  return { ma5: a.ma5?.[i], ma20: a.ma20?.[i] };
});
function toneOf(v: any, ref: any) {
  if (v == null || ref == null) return '';
  return v > ref ? 'up' : v < ref ? 'down' : 'flat';
}

function compactVol(v: number) {
  if (v == null) return '';
  const hands = v / 100;
  if (Math.abs(hands) >= 1e8) return `${(hands / 1e8).toFixed(1)}亿`;
  if (Math.abs(hands) >= 1e4) return `${(hands / 1e4).toFixed(1)}万`;
  return `${hands.toFixed(0)}`;
}

// 缩放/平移状态：跨 setOption 重绘保留当前视窗；仅在数据集（代码/周期/新K线）变化时重置
let zoomState: { start: number; end: number } | null = null;
let lastDatasetKey = '';
function datasetKey(bars: any[]): string {
  if (!bars.length) return '';
  const a = String(bars[0]?.date || '');
  const b = String(bars[bars.length - 1]?.date || '');
  return `${a}|${b}|${bars.length}|${props.isMinute ? 1 : 0}`;
}
function defaultZoom(n: number): { start: number; end: number } {
  const show = Math.min(120, Math.max(1, n));
  return { start: n > show ? Math.max(0, (1 - show / n) * 100) : 0, end: 100 };
}
function minZoomSpan(n: number): number {
  const bars = Math.min(n, Math.max(1, 2));
  return Math.max(0.5, (bars / n) * 100);
}
function buildDataZoom(xAxisCount: number, n: number) {
  const z = zoomState || defaultZoom(n);
  // 自定义滚轮缩放（见 onWheel）：默认停留在最新端时始终锚定最新一根 K 线；
  // ECharts 内置仅保留拖拽平移。
  return {
    type: 'inside',
    xAxisIndex: Array.from({ length: xAxisCount }, (_, i) => i),
    filterMode: 'filter',
    zoomOnMouseWheel: false,
    moveOnMouseMove: true,
    moveOnMouseWheel: false,
    preventDefaultMouseMove: false,
    start: Math.max(0, Math.min(100, z.start)),
    end: Math.max(0, Math.min(100, z.end)),
  };
}

function labelOf(b: any): string {
  const d = String(b?.date || '');
  return props.isMinute && d.length >= 16 ? d.slice(5) : d;
}
function gridRight(): number { return pd.value >= 3 ? 68 : 58; }

function buildOption() {
  const t = getChartTokens();
  const digits = pd.value;
  const bars = safeBars.value;
  const n = bars.length;
  const hasSub = props.subIndicator && props.subIndicator !== 'none';
  const cats = bars.map(labelOf);
  const grid: any[] = [];
  if (hasSub) {
    grid.push(
      { left: 8, right: gridRight(), top: 12, height: '50%' },
      { left: 8, right: gridRight(), top: '64%', height: '12%' },
      { left: 8, right: gridRight(), top: '79%', bottom: 26 },
    );
  } else {
    grid.push(
      { left: 8, right: gridRight(), top: 12, height: '64%' },
      { left: 8, right: gridRight(), top: '77%', bottom: 26 },
    );
  }
  const xAxisCount = grid.length;
  const xAxis: any[] = [];
  const yAxis: any[] = [];
  for (let i = 0; i < xAxisCount; i++) {
    xAxis.push({
      type: 'category', gridIndex: i, data: cats, boundaryGap: true,
      axisLine: { show: false }, axisTick: { show: false },
      axisLabel: i === xAxisCount - 1
        ? { color: t.textTertiary, fontSize: 11, hideOverlap: true, fontFamily: 'var(--font-mono), monospace' }
        : { show: false },
      axisPointer: { label: { show: i === xAxisCount - 1, backgroundColor: t.overlay, color: t.textPrimary, borderColor: t.borderDefault, borderWidth: 1, fontFamily: 'var(--font-mono), monospace' } },
      splitLine: { show: false },
    });
  }
  // yAxis 0: price
  yAxis.push({
    type: 'value', gridIndex: 0, scale: true, position: 'right', splitNumber: 4,
    axisLine: { show: false }, axisTick: { show: false },
    axisLabel: { color: t.textTertiary, fontSize: 11, fontFamily: 'var(--font-mono), monospace', formatter: (v: number) => v.toFixed(digits) },
    splitLine: { lineStyle: { color: t.borderSubtle, width: 1 } },
  });
  // yAxis 1: volume
  yAxis.push({
    type: 'value', gridIndex: 1, scale: true, position: 'right', splitNumber: 2,
    axisLine: { show: false }, axisTick: { show: false },
    axisLabel: { color: t.textTertiary, fontSize: 10, formatter: (v: number) => compactVol(v) },
    splitLine: { lineStyle: { color: t.borderSubtle, width: 1, opacity: 0.6 } },
  });
  if (hasSub) {
    yAxis.push({
      type: 'value', gridIndex: 2, scale: true, position: 'right', splitNumber: 3,
      axisLine: { show: false }, axisTick: { show: false },
      axisLabel: { color: t.textTertiary, fontSize: 10, fontFamily: 'var(--font-mono), monospace' },
      splitLine: { lineStyle: { color: t.borderSubtle, width: 1, opacity: 0.5 } },
    });
  }

  const series: any[] = [];
  // Candlestick
  const markLineData: any[] = [];
  if (props.showSR && props.levels) {
    const pushLine = (price: any, label: string, color: string, width = 1, pos = 'insideEndTop') => {
      const p = Number(price);
      if (!Number.isFinite(p) || p <= 0) return;
      markLineData.push({
        yAxis: p, name: label,
        lineStyle: { color, type: 'dashed', width },
        label: {
          show: true, position: pos, formatter: `${label} ${p.toFixed(digits)}`,
          color, fontSize: 10, backgroundColor: t.overlay, padding: [1, 4], borderRadius: 2,
        },
      });
    };
    pushLine(props.levels.support, '支撑', t.support, 1, 'insideEndTop');
    pushLine(props.levels.resistance, '压力', t.resistance, 1, 'insideEndTop');
    pushLine(props.levels.stop, '止损', t.stop, 1.5, 'insideEndBottom');
  }
  series.push({
    name: 'K线', type: 'candlestick', xAxisIndex: 0, yAxisIndex: 0,
    data: bars.map(b => [b.open, b.close, b.low, b.high]),
    itemStyle: { color: t.up, color0: t.down, borderColor: t.up, borderColor0: t.down, borderWidth: 1 },
    barMaxWidth: 12,
    markLine: {
      silent: true, symbol: 'none', animation: false, precision: 2,
      data: markLineData,
    },
  });
  // Volume
  series.push({
    name: '成交量', type: 'bar', xAxisIndex: 1, yAxisIndex: 1, barMaxWidth: 12,
    data: bars.map(b => ({
      value: b.volume,
      itemStyle: { color: b.close >= b.open ? t.up : t.down, opacity: 0.62 },
    })),
    animation: false,
  });
  // MA
  const maSeries = props.analysis?.ma?.series;
  if (props.showMA && maSeries) {
    const defs: [string, string, string][] = [
      ['ma5', 'MA5', t.ma5], ['ma10', 'MA10', t.ma10], ['ma20', 'MA20', t.ma20], ['ma60', 'MA60', t.ma60],
    ];
    for (const [key, name, color] of defs) {
      if (!maSeries[key]) continue;
      series.push({
        name, type: 'line', xAxisIndex: 0, yAxisIndex: 0, data: maSeries[key],
        showSymbol: false, smooth: false, connectNulls: false,
        lineStyle: { width: 1.25, color }, itemStyle: { color }, emphasis: { disabled: true },
        animation: false, z: 4,
      });
    }
  }
  // BOLL
  const boll = props.analysis?.boll?.series;
  if (props.showBOLL && boll) {
    const defs: [string, string][] = [['up', 'BOLL上轨'], ['mid', 'BOLL中轨'], ['low', 'BOLL下轨']];
    for (const [key, name] of defs) {
      if (!boll[key]) continue;
      series.push({
        name, type: 'line', xAxisIndex: 0, yAxisIndex: 0, data: boll[key], showSymbol: false,
        smooth: false, connectNulls: false,
        lineStyle: { width: 1, color: key === 'mid' ? t.accent : t.textTertiary, type: key === 'mid' ? 'solid' : 'dashed', opacity: 0.85 },
        itemStyle: { color: t.textTertiary }, animation: false, z: 2,
      });
    }
  }
  // Sub indicator
  if (hasSub) {
    if (props.subIndicator === 'macd' && props.analysis?.macd?.series) {
      const s = props.analysis.macd.series;
      series.push({
        name: 'MACD柱', type: 'bar', xAxisIndex: 2, yAxisIndex: 2, barMaxWidth: 8,
        data: (s.hist || []).map((v: number) => ({ value: v, itemStyle: { color: v >= 0 ? t.up : t.down, opacity: 0.75 } })),
        animation: false,
      });
      series.push({
        name: 'DIF', type: 'line', xAxisIndex: 2, yAxisIndex: 2, data: s.dif, showSymbol: false, smooth: false,
        lineStyle: { width: 1.1, color: t.accent }, itemStyle: { color: t.accent }, animation: false,
      });
      series.push({
        name: 'DEA', type: 'line', xAxisIndex: 2, yAxisIndex: 2, data: s.dea, showSymbol: false, smooth: false,
        lineStyle: { width: 1.1, color: t.ma5 }, itemStyle: { color: t.ma5 }, animation: false,
      });
    } else if (props.subIndicator === 'kdj' && props.analysis?.kdj?.series) {
      const s = props.analysis.kdj.series;
      const defs: [string, string, string][] = [['k', 'K', t.ma10], ['d', 'D', t.ma5], ['j', 'J', t.ma20]];
      for (const [key, name, color] of defs) {
        series.push({
          name, type: 'line', xAxisIndex: 2, yAxisIndex: 2, data: s[key], showSymbol: false, smooth: false,
          lineStyle: { width: 1.1, color }, itemStyle: { color }, animation: false,
        });
      }
    } else if (props.subIndicator === 'rsi' && props.analysis?.rsi?.series) {
      const s = props.analysis.rsi.series;
      const defs: [string, string, string][] = [['rsi6', 'RSI6', t.ma10], ['rsi12', 'RSI12', t.ma5], ['rsi24', 'RSI24', t.ma20]];
      for (const [key, name, color] of defs) {
        if (!s[key]) continue;
        series.push({
          name, type: 'line', xAxisIndex: 2, yAxisIndex: 2, data: s[key], showSymbol: false, smooth: false,
          lineStyle: { width: 1.1, color }, itemStyle: { color }, animation: false,
        });
      }
    }
  }

  return {
    animation: false,
    backgroundColor: 'transparent',
    grid,
    xAxis,
    yAxis,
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
        const p = Array.isArray(params) ? params[0] : params;
        if (!p) return '';
        const b = bars[p.dataIndex];
        if (!b) return '';
        const prev = p.dataIndex > 0 ? bars[p.dataIndex - 1].close : b.open;
        const pct = prev ? ((b.close - prev) / prev) * 100 : null;
        const cls = pct != null && pct > 0 ? t.up : pct != null && pct < 0 ? t.down : t.flat;
        const row = (k: string, v: string) => `<div style="display:flex;justify-content:space-between;gap:16px"><span style="color:${t.textSecondary}">${k}</span><span style="font-family:var(--font-mono),monospace">${v}</span></div>`;
        return `<div style="font-family:var(--font-mono),monospace;font-size:11.5px;color:${t.textSecondary}">${b.date}</div>`
          + `<div style="margin-top:4px;min-width:150px">`
          + row('开', fmtPrice(b.open, digits)) + row('高', fmtPrice(b.high, digits)) + row('低', fmtPrice(b.low, digits))
          + row('收', `<span style="color:${cls}">${fmtPrice(b.close, digits)}</span>`)
          + row('涨跌', `<span style="color:${cls}">${fmtPct(pct)}</span>`)
          + row('量', fmtVolume(b.volume)) + row('额', fmtAmount(b.amount))
          + `</div>`;
      },
    },
    dataZoom: [buildDataZoom(xAxisCount, n)],
    series,
  };
}

function render() {
  if (props.loading || props.error || !safeBars.value.length) return;
  const key = datasetKey(safeBars.value);
  if (key !== lastDatasetKey) {
    lastDatasetKey = key;
    zoomState = defaultZoom(safeBars.value.length); // 切换股票/周期/新增K线后才重置视窗
  } else if (!zoomState) {
    zoomState = defaultZoom(safeBars.value.length);
  }
  bindChartEvents();
  setOption(buildOption(), { notMerge: true, lazyUpdate: false });
  attachHover();
}

// 监听 datazoom 事件保存视窗，避免行情刷新/主题切换重绘时把用户缩放重置回默认 120 根
let boundChart: any = null;
let onDataZoomFn: any = null;
function bindChartEvents() {
  const chart: any = getInstance();
  if (!chart || boundChart === chart) return;
  if (boundChart) {
    try { boundChart.off('datazoom', onDataZoomFn); } catch (e) { /* ignore */ }
  }
  boundChart = chart;
  onDataZoomFn = (e: any) => {
    if (!e) return;
    if (Number.isFinite(e.start) && Number.isFinite(e.end)) {
      zoomState = { start: e.start, end: e.end };
    }
  };
  try {
    chart.on('datazoom', onDataZoomFn);
  } catch (e) { /* ignore */ }
}

function applyZoom(start: number, end: number) {
  const n = safeBars.value.length;
  if (!n) return;
  const minSpan = minZoomSpan(n);
  let span = Math.max(minSpan, Math.min(100, end - start));
  let s = Math.max(0, Math.min(100 - span, start));
  zoomState = { start: s, end: s + span };
  const chart: any = getInstance();
  if (chart) {
    try {
      chart.dispatchAction({ type: 'dataZoom', start: zoomState.start, end: zoomState.end });
    } catch (e) { /* ignore */ }
  }
}

// 滚轮缩放：
// - 当前视窗在最新端（end≈100）时缩放始终锚定最新 K 线，不会把最新柱子挤出右侧；
// - 已拖动到历史区间时以鼠标位置为锚点缩放；
// - Shift + 滚轮横向平移；双击还原最近 120 根。
function onWheel(e: WheelEvent) {
  if (!safeBars.value.length || props.loading || props.error) return;
  const n = safeBars.value.length;
  const rect = el.value?.getBoundingClientRect();
  if (!rect) return;
  const cur = zoomState || defaultZoom(n);
  let start = cur.start, end = cur.end;
  const span = Math.max(0.01, end - start);
  if (e.shiftKey) {
    e.preventDefault();
    const step = -Math.sign(e.deltaY || e.deltaX || 0) * span * 0.12;
    let ns = Math.max(0, Math.min(100 - span, start + step));
    applyZoom(ns, ns + span);
    return;
  }
  e.preventDefault();
  const minSpan = minZoomSpan(n);
  const dy = Math.max(-600, Math.min(600, Number(e.deltaY) || 0));
  if (!dy) return;
  const factor = Math.exp(dy * 0.0015); // dy<0 放大，dy>0 缩小
  const newSpan = Math.max(minSpan, Math.min(100, span * factor));
  if (newSpan === span) return;
  if (end >= 99.9) {
    // 锚定最新端
    start = 100 - newSpan;
    end = 100;
  } else {
    const plotLeft = rect.left + 8;
    const plotWidth = Math.max(1, rect.width - 8 - gridRight());
    const ratio = Math.max(0, Math.min(1, (e.clientX - plotLeft) / plotWidth));
    const anchor = start + span * ratio;
    start = anchor - newSpan * ratio;
    end = start + newSpan;
    if (start < 0) { end -= start; start = 0; }
    if (end > 100) { start -= end - 100; end = 100; }
  }
  applyZoom(start, end);
}

let zr: any = null;
let onMove: any = null;
let onOut: any = null;
function onDblClick(e: MouseEvent) {
  if (!safeBars.value.length || props.loading || props.error) return;
  e.preventDefault();
  const z = defaultZoom(safeBars.value.length);
  hoverIdx.value = null;
  applyZoom(z.start, z.end); // 双击还原最近 120 根（包含最新一根）
}

function attachHover() {
  const chart: any = getInstance();
  if (!chart || zr === chart.getZr()) return;
  zr = chart.getZr();
  onMove = (e: any) => {
    try {
      const x = Number.isFinite(e.offsetX) ? e.offsetX : e.zrX;
      const y = Number.isFinite(e.offsetY) ? e.offsetY : e.zrY;
      if (!Number.isFinite(x) || !Number.isFinite(y)) { hoverIdx.value = null; return; }
      const pt = chart.convertFromPixel({ gridIndex: 0 }, [x, y]);
      if (pt == null) { hoverIdx.value = null; return; }
      const v = Array.isArray(pt) ? pt[0] : pt;
      let i: number | null = null;
      if (typeof v === 'number' && Number.isFinite(v)) i = Math.round(v);
      else if (typeof v === 'string') {
        // 类目轴部分版本返回类目名而非索引
        const bars = safeBars.value;
        const idx = bars.findIndex(b => labelOf(b) === v || String(b.date) === v);
        if (idx >= 0) i = idx;
      }
      hoverIdx.value = i != null && i >= 0 && i < safeBars.value.length ? i : null;
    } catch (err) { hoverIdx.value = null; }
  };
  onOut = () => { hoverIdx.value = null; };
  zr.on('mousemove', onMove);
  zr.on('globalout', onOut);
}

function cleanupHover() {
  if (zr && onMove) {
    try { zr.off('mousemove', onMove); zr.off('globalout', onOut); } catch (e) { /* ignore */ }
  }
  zr = null; onMove = null; onOut = null;
}

function downloadPng(name = 'kline') {
  const chart: any = getInstance();
  if (!chart) return;
  const t = getChartTokens();
  const url = chart.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: t.surface });
  const a = document.createElement('a');
  a.href = url; a.download = `${name}.png`; a.click();
}
defineExpose({ downloadPng });

watch(() => [app.effectiveTheme, app.settings?.display?.colorScheme, app.settings?.display?.density], () => nextTick(() => { render(); }), { flush: 'post' });
onMounted(() => {
  nextTick(render);
  el.value?.addEventListener('wheel', onWheel, { passive: false, capture: true });
  el.value?.addEventListener('dblclick', onDblClick, true);
});
onBeforeUnmount(() => {
  el.value?.removeEventListener('wheel', onWheel, true);
  el.value?.removeEventListener('dblclick', onDblClick, true);
  cleanupHover(); if (boundChart) { try { boundChart.off('datazoom', onDataZoomFn); } catch (e) { /* ignore */ } boundChart = null; } });
watch(() => [props.bars, props.analysis, props.levels?.support, props.levels?.resistance, props.levels?.stop, props.subIndicator, props.showMA, props.showBOLL, props.showSR, props.loading, props.error],
  () => { hoverIdx.value = null; nextTick(render); }, { deep: true });
</script>

<style scoped>
.kline-wrap { position: relative; }
.chart-canvas { width: 100%; }
.ohlc-bar { position: absolute; top: 2px; left: 10px; z-index: 5; display: flex; gap: 10px; align-items: center; font-size: 11px; color: var(--text-secondary); pointer-events: none; flex-wrap: wrap; max-width: calc(100% - 70px); background: color-mix(in srgb, var(--bg-surface) 82%, transparent); padding: 2px 4px; border-radius: 3px; }
.ohlc-bar b { font-weight: 500; }
.ohlc-date { color: var(--text-tertiary); }
.chart-overlay { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; z-index: 6; background: var(--bg-surface); }
.error-inline { color: var(--risk-critical); font-size: 12px; }
</style>
