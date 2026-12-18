<template>
  <canvas ref="canvas" :width="w * dpr" :height="h * dpr" :style="{ width: w + 'px', height: h + 'px' }" class="spark" aria-hidden="true"></canvas>
</template>

<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, watch, computed, nextTick } from 'vue';

const props = withDefaults(defineProps<{
  values: number[];
  width?: number;
  height?: number;
  prevClose?: number | null;
  max?: number;
}>(), { width: 72, height: 24, prevClose: null, max: 120 });

const canvas = ref<HTMLCanvasElement | null>(null);
const w = computed(() => props.width);
const h = computed(() => props.height);
const dpr = Math.min(2, window.devicePixelRatio || 1);

function css(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function draw() {
  const el = canvas.value;
  if (!el) return;
  const ctx = el.getContext('2d');
  if (!ctx) return;
  const scale = dpr;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, w.value, h.value);
  let vals = (props.values || []).filter(v => Number.isFinite(Number(v))).map(Number);
  if (vals.length < 2) {
    // 单点画一条水平短线
    if (vals.length === 1) {
      ctx.fillStyle = css('--text-tertiary');
      ctx.fillRect(1, h.value / 2, w.value - 2, 1);
    }
    return;
  }
  if (vals.length > props.max) vals = vals.slice(-props.max);
  const pc = props.prevClose != null && Number.isFinite(Number(props.prevClose)) ? Number(props.prevClose) : null;
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (pc != null && pc > 0) {
    // 昨收若在合理范围（±20% 内）纳入坐标系
    if (pc >= lo * 0.8 && pc <= hi * 1.2) { lo = Math.min(lo, pc); hi = Math.max(hi, pc); }
  }
  const span = hi - lo || (hi * 0.001 || 1);
  const padTop = 2, padBot = 2;
  const y = (v: number) => padTop + (1 - (v - lo) / span) * (h.value - padTop - padBot);
  const x = (i: number) => (i / (vals.length - 1)) * (w.value - 2) + 1;

  const up = css('--market-up') || '#f05a62';
  const down = css('--market-down') || '#2ebd85';
  const ref = pc != null ? pc : vals[0];
  const last = vals[vals.length - 1];
  const color = last >= ref ? up : down;

  if (pc != null) {
    const yb = y(pc);
    ctx.save();
    ctx.strokeStyle = css('--border-strong') || '#3a4654';
    ctx.globalAlpha = 0.65;
    ctx.setLineDash([2, 2]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(1, yb);
    ctx.lineTo(w.value - 1, yb);
    ctx.stroke();
    ctx.restore();
  }
  // 面积填充（极淡，增强趋势可读性）
  ctx.save();
  ctx.globalAlpha = 0.1;
  ctx.fillStyle = color;
  ctx.beginPath();
  vals.forEach((v, i) => {
    const px = x(i), py = y(v);
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  });
  ctx.lineTo(x(vals.length - 1), h.value);
  ctx.lineTo(x(0), h.value);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = color;
  ctx.lineWidth = 1.35;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  vals.forEach((v, i) => {
    const px = x(i), py = y(v);
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  });
  ctx.stroke();
  // 末端小点
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x(vals.length - 1), y(last), 1.4, 0, Math.PI * 2);
  ctx.fill();
}

let mo: MutationObserver | null = null;
onMounted(() => {
  nextTick(draw);
  mo = new MutationObserver(() => draw());
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-color'] });
});
onBeforeUnmount(() => { try { mo?.disconnect(); } catch (e) { /* ignore */ } });
watch(() => [props.values, props.width, props.height, props.prevClose], () => draw(), { deep: true });
</script>

<style scoped>
.spark { display: block; }
</style>
