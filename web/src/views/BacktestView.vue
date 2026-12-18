<template>
  <div class="page">
    <div class="page-head">
      <h1 class="page-title">策略回测</h1>
      <span class="page-desc">6 策略 · ATR 止损 / 滑点 / 一字板约束 · 默认剔除在途 K 线</span>
    </div>
    <div class="grid-2" style="grid-template-columns: 330px minmax(0, 1fr);align-items:start">
      <aside class="panel" style="position:sticky;top:10px">
        <div class="panel-head"><span class="panel-title">回测配置</span><div class="spacer"></div><button class="btn btn-xs btn-ghost" @click="resetForm">重置</button></div>
        <div class="panel-body stack">
          <div class="field"><label class="field-label">股票代码</label><input v-model="form.code" class="input mono" placeholder="600519" /></div>
          <div class="field">
            <label class="field-label">策略</label>
            <select v-model="form.strategy" class="select">
              <option value="ma-cross">ma-cross 均线交叉</option>
              <option value="rsi">rsi RSI 超买超卖</option>
              <option value="macd">macd MACD 金叉死叉</option>
              <option value="score">score 综合评分</option>
              <option value="resonance">resonance 共振策略</option>
              <option value="buy-hold">buy-hold 买入持有</option>
            </select>
            <div class="tertiary" style="font-size:11px">{{ strategyDesc }}</div>
          </div>
          <div class="form-grid">
            <template v-if="form.strategy === 'ma-cross'">
              <div class="field"><label class="field-label">快线</label><input v-model.number="form.fast" class="input mono" type="number" min="2" /></div>
              <div class="field"><label class="field-label">慢线</label><input v-model.number="form.slow" class="input mono" type="number" min="3" /></div>
            </template>
            <template v-else-if="form.strategy === 'rsi'">
              <div class="field"><label class="field-label">RSI 周期</label><input v-model.number="form.rsiPeriod" class="input mono" type="number" min="2" /></div>
              <div class="field"><label class="field-label">超卖</label><input v-model.number="form.oversold" class="input mono" type="number" /></div>
              <div class="field"><label class="field-label">超买</label><input v-model.number="form.overbought" class="input mono" type="number" /></div>
            </template>
            <template v-else-if="form.strategy === 'macd'">
              <div class="field"><label class="field-label">快线</label><input v-model.number="form.fast" class="input mono" type="number" /></div>
              <div class="field"><label class="field-label">慢线</label><input v-model.number="form.slow" class="input mono" type="number" /></div>
              <div class="field"><label class="field-label">信号线</label><input v-model.number="form.signal" class="input mono" type="number" /></div>
            </template>
            <template v-else-if="form.strategy === 'score'">
              <div class="field"><label class="field-label">买入评分</label><input v-model.number="form.scoreBuy" class="input mono" type="number" min="0" max="100" /></div>
              <div class="field"><label class="field-label">卖出评分</label><input v-model.number="form.scoreSell" class="input mono" type="number" min="0" max="100" /></div>
            </template>
            <template v-else-if="form.strategy === 'resonance'">
              <div class="field"><label class="field-label">评分门槛</label><input v-model.number="form.scoreMin" class="input mono" type="number" min="0" max="100" /></div>
              <div class="field"><label class="field-label">ADX 门槛</label><input v-model.number="form.adx" class="input mono" type="number" min="0" /></div>
            </template>
          </div>
          <div class="form-grid">
            <div class="field"><label class="field-label">周期</label><select v-model="form.period" class="select"><option value="day">日线</option><option value="week">周线</option><option value="60min">60分</option></select></div>
            <div class="field"><label class="field-label">回看根数</label><input v-model.number="form.count" class="input mono" type="number" min="30" max="500" /></div>
          </div>
          <div class="form-grid">
            <div class="field"><label class="field-label">手续费率</label><input v-model.number="form.fee" class="input mono" type="number" step="0.0001" /></div>
            <div class="field"><label class="field-label">滑点</label><input v-model.number="form.slippage" class="input mono" type="number" step="0.0001" /></div>
            <div class="field"><label class="field-label">ATR 止损倍数（0=关）</label><input v-model.number="form.stopLossAtr" class="input mono" type="number" step="0.5" min="0" /></div>
          </div>
          <label class="checkbox"><input v-model="form.limitCheck" type="checkbox" /><span>一字板约束（涨跌停无法成交跳过信号）</span></label>
          <label class="checkbox"><input v-model="form.includeForming" type="checkbox" /><span>包含在途 K 线（默认剔除）</span></label>
          <label class="checkbox"><input v-model="form.refresh" type="checkbox" /><span>强制刷新 K 线缓存</span></label>
          <button class="btn btn-primary" :disabled="running || !form.code.trim()" @click="run">{{ running ? '回测中…' : '运行回测' }}</button>
          <div v-if="error" class="field-error">{{ error }}</div>
        </div>
      </aside>

      <section class="stack">
        <div v-if="!result && !running" class="panel"><div class="empty-state"><div class="title">配置参数后运行回测</div><div>结果基于历史回测，不代表未来收益；默认剔除盘中未收盘 K 线。</div></div></div>
        <div v-if="running" class="panel"><div class="empty-state">加载 K 线并回测中…</div></div>
        <template v-if="result">
          <div class="kpi-row">
            <div class="kpi-card"><div class="kpi-label">总收益</div><div class="kpi-value" :class="tone(result.totalReturnPct)">{{ fmtPct(result.totalReturnPct) }}</div><div class="kpi-sub">年化 {{ fmtPct(result.annualizedReturnPct) }}</div></div>
            <div class="kpi-card"><div class="kpi-label">买入持有</div><div class="kpi-value" :class="tone(result.buyHoldReturnPct)">{{ fmtPct(result.buyHoldReturnPct) }}</div><div class="kpi-sub">超额 {{ fmtPct(result.totalReturnPct - result.buyHoldReturnPct) }}</div></div>
            <div class="kpi-card"><div class="kpi-label">最大回撤</div><div class="kpi-value down">-{{ fmtNum(result.maxDrawdownPct) }}%</div><div class="kpi-sub">峰值到谷底</div></div>
            <div class="kpi-card"><div class="kpi-label">胜率 / 盈亏比</div><div class="kpi-value">{{ result.winRate != null ? result.winRate + '%' : '—' }}</div><div class="kpi-sub">盈亏比 {{ result.profitFactor != null ? result.profitFactor : (result.numTrades ? '∞' : '—') }}</div></div>
            <div class="kpi-card"><div class="kpi-label">交易次数</div><div class="kpi-value">{{ result.numTrades }}</div><div class="kpi-sub">平均持仓 {{ result.avgHoldBars != null ? result.avgHoldBars + ' 根' : '—' }}</div></div>
            <div class="kpi-card"><div class="kpi-label">夏普</div><div class="kpi-value">{{ result.sharpe != null ? result.sharpe : '—' }}</div><div class="kpi-sub">ATR止损触发 {{ result.stopLossTriggered || 0 }} 次</div></div>
          </div>
          <div class="chart-card">
            <div class="chart-head">
              <span class="chart-title">权益曲线与回撤</span>
              <span class="badge">{{ result.strategyLabel }}</span>
              <span class="tertiary" style="font-size:11px">{{ result.code }} · {{ result.period }} · {{ result.bars }} 根 · {{ result.strategyDescribe }}</span>
              <div class="spacer"></div>
              <span class="tertiary" style="font-size:11px">费用 {{ result.fee * 1000 }}‰/边 · 滑点 {{ result.slippage * 1000 }}‰/边{{ result.stopLossAtr ? ' · ATR止损 ' + result.stopLossAtr + '×' : '' }}{{ result.limitCheck ? ' · 一字板约束' : '' }}</span>
            </div>
            <div class="chart-body">
              <EquityChart :equity="result.equity" :buy-hold="buyHoldSeries" :dates="datesSeries" :height="340" />
            </div>
            <div class="chart-foot">实线=策略收益%，虚线=买入持有，副图=回撤%；初始权益=1.0。</div>
          </div>
          <div class="panel">
            <div class="panel-head"><span class="panel-title">交易明细</span><span class="badge">{{ result.trades?.length || 0 }} 笔</span></div>
            <div class="dt-wrap" style="max-height:320px">
              <table class="dt">
                <thead><tr><th>#</th><th>买入日期</th><th>卖出日期</th><th class="num">买入价</th><th class="num">卖出价</th><th class="num">收益%</th><th>退出原因</th><th>持有根数</th></tr></thead>
                <tbody>
                  <tr v-if="!result.trades?.length"><td colspan="8"><div class="empty-state">无完整交易，可加大回看根数或放宽策略参数</div></td></tr>
                  <tr v-for="(t, i) in result.trades || []" :key="i">
                    <td class="mono tertiary">{{ i + 1 }}</td>
                    <td class="mono">{{ result.barsData?.[t.buyIdx]?.date || '#' + t.buyIdx }}</td>
                    <td class="mono">{{ result.barsData?.[t.sellIdx]?.date || '#' + t.sellIdx }}</td>
                    <td class="num mono">{{ fmtPriceFor(t.buyPrice, result.code) }}</td>
                    <td class="num mono">{{ fmtPriceFor(t.sellPrice, result.code) }}</td>
                    <td class="num mono" :class="tone(t.returnPct)">{{ fmtPct(t.returnPct) }}</td>
                    <td><span class="badge">{{ reasonLabel(t.reason) }}</span></td>
                    <td class="mono">{{ t.sellIdx - t.buyIdx }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </template>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import EquityChart from '@/charts/EquityChart.vue';
import { api } from '@/api/rest';
import { fmtPrice, fmtPriceFor, fmtPct, fmtNum, tone } from '@/composables/useFormat';

const defaultForm = () => ({
  code: '', strategy: 'ma-cross', fast: 5, slow: 20, rsiPeriod: 14, oversold: 30, overbought: 70, signal: 9,
  scoreBuy: 60, scoreSell: 40, scoreMin: 60, adx: 25,
  period: 'day', count: 500, fee: 0.0005, slippage: 0, stopLossAtr: 0, limitCheck: false, includeForming: false, refresh: false,
});
const form = ref<any>(defaultForm());
const running = ref(false);
const error = ref('');
const result = ref<any>(null);

const STRATEGY_DESC: Record<string, string> = {
  'ma-cross': '快线上穿慢线买入、下穿卖出；经典趋势跟随。',
  'rsi': 'RSI 低于超卖买入、高于超买卖出；均值回归。',
  'macd': 'DIF 上穿 DEA 买入、下穿卖出。',
  'score': '综合评分上穿买入阈值买入、跌破卖出阈值卖出（与实战打分同口径）。',
  'resonance': '评分≥门槛 + 均线多头 + MACD非空 + ADX≥门槛 共振买入（与实战共振同口径）。',
  'buy-hold': '首日买入持有至末日，作为基准对照。',
};
const strategyDesc = computed(() => STRATEGY_DESC[form.value.strategy] || '');

const datesSeries = computed(() => {
  const bars = result.value?.barsData || [];
  const eq = result.value?.equity || [];
  if (bars.length === eq.length) return bars.map((b: any) => b.date);
  return eq.map((_: any, i: number) => String(i));
});
const buyHoldSeries = computed(() => {
  const bars = result.value?.barsData || [];
  if (!bars.length) return null;
  const c0 = bars[0].close || 1;
  return bars.map((b: any) => b.close / c0);
});
function reasonLabel(r: string) {
  return ({ signal: '信号', stop: 'ATR止损', end: '回测结束', limit: '一字板' } as Record<string, string>)[r] || r || '—';
}
async function run() {
  error.value = '';
  if (!form.value.code.trim()) { error.value = '请输入股票代码'; return; }
  running.value = true;
  try {
    const f = form.value;
    const body: any = {
      code: f.code.trim(), strategy: f.strategy, period: f.period, count: f.count,
      fee: f.fee, slippage: f.slippage, stopLossAtr: f.stopLossAtr, limitCheck: f.limitCheck,
      includeForming: f.includeForming, refresh: f.refresh,
    };
    if (f.strategy === 'ma-cross') { body.fast = f.fast; body.slow = f.slow; }
    if (f.strategy === 'rsi') { body.rsiPeriod = f.rsiPeriod; body.oversold = f.oversold; body.overbought = f.overbought; }
    if (f.strategy === 'macd') { body.fast = f.fast; body.slow = f.slow; body.signal = f.signal; }
    if (f.strategy === 'score') { body.scoreBuy = f.scoreBuy; body.scoreSell = f.scoreSell; }
    if (f.strategy === 'resonance') { body.scoreMin = f.scoreMin; body.adx = f.adx; }
    result.value = await api.post('/backtest', body);
  } catch (e: any) { error.value = e.message || '回测失败'; }
  finally { running.value = false; }
}
function resetForm() { form.value = defaultForm(); error.value = ''; result.value = null; }
onMounted(() => {
  const sp = new URLSearchParams(window.location.search);
  if (sp.get('code')) form.value.code = sp.get('code')!;
  if (sp.get('strategy')) form.value.strategy = sp.get('strategy')!;
  if (sp.get('strategy')) run();
});
</script>
