import { onMounted, onBeforeUnmount, watch, type Ref } from 'vue';
import { echarts } from './echarts';
import type { EChartsType } from 'echarts/core';

export function useEChart(elRef: Ref<HTMLElement | null>) {
  let chart: EChartsType | null = null;
  let ro: ResizeObserver | null = null;
  let visible = !document.hidden;
  let pendingFull: any = null;
  let pendingFullOpts: any = null;
  let pendingMerges: any[] = [];

  function init() {
    if (!elRef.value || chart) return;
    chart = echarts.init(elRef.value, undefined, { renderer: 'canvas' });
    ro = new ResizeObserver(() => {
      if (!chart) return;
      try { chart.resize(); } catch (e) { /* ignore */ }
    });
    ro.observe(elRef.value);
  }

  function dispose() {
    try { ro?.disconnect(); } catch (e) { /* ignore */ }
    ro = null;
    try { chart?.dispose(); } catch (e) { /* ignore */ }
    chart = null;
  }

  function setOption(opt: any, opts: any = { notMerge: true, lazyUpdate: false }) {
    if (!visible && !opts.force) { pendingFull = opt; pendingFullOpts = opts; pendingMerges = []; return; }
    pendingFull = null; pendingFullOpts = null; pendingMerges = [];
    if (!chart) init();
    if (!chart) return;
    try { chart.setOption(opt, opts); } catch (e) { console.warn('setOption failed', e); }
  }

  function mergeOption(part: any) {
    if (!visible) { pendingMerges.push(part); return; }
    if (!chart) return;
    try { chart.setOption(part, { notMerge: false, lazyUpdate: true }); } catch (e) { /* ignore */ }
  }

  function resize() {
    if (!chart || !visible) return;
    try { chart.resize(); } catch (e) { /* ignore */ }
  }

  function getInstance() { return chart; }

  const onVis = () => {
    visible = !document.hidden;
    if (!visible) return;
    resize();
    if (!chart) init();
    if (!chart) return;
    try {
      if (pendingFull) {
        chart.setOption(pendingFull, pendingFullOpts || { notMerge: true });
        pendingFull = null; pendingFullOpts = null; pendingMerges = [];
      } else if (pendingMerges.length) {
        for (const part of pendingMerges) chart.setOption(part, { notMerge: false, lazyUpdate: true });
        pendingMerges = [];
      }
    } catch (e) { /* ignore */ }
  };

  onMounted(() => {
    init();
    document.addEventListener('visibilitychange', onVis);
  });
  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', onVis);
    dispose();
  });

  return { init, dispose, setOption, mergeOption, resize, getInstance };
}
