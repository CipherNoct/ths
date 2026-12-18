<template>
  <div class="page">
    <div class="page-head">
      <h1 class="page-title">选股扫描</h1>
      <span class="page-desc">11 种技术条件 · 自选/持仓 / 代码 / 关键词建池 · 大盘普跌门控</span>
    </div>
    <div class="scanner-layout">
      <aside class="panel scanner-config">
        <div class="panel-head"><span class="panel-title">扫描条件</span><div class="spacer"></div><button class="btn btn-xs btn-ghost" @click="resetCriteria">重置</button></div>
        <div class="panel-body stack">
          <div class="field">
            <label class="field-label">股票池</label>
            <div class="segmented" style="width:100%">
              <button :class="{ active: poolSource === 'watchlist' }" @click="poolSource = 'watchlist'">自选∪持仓</button>
              <button :class="{ active: poolSource === 'codes' }" @click="poolSource = 'codes'">指定代码</button>
              <button :class="{ active: poolSource === 'universe' }" @click="poolSource = 'universe'">关键词</button>
            </div>
          </div>
          <div class="field" v-if="poolSource === 'codes'"><label class="field-label">代码（逗号分隔）</label><input v-model="codesInput" class="input mono" placeholder="600519,000001" /></div>
          <div class="field" v-if="poolSource === 'universe'"><label class="field-label">关键词（名称/拼音/板块，需 Bridge 在线）</label><input v-model="universeInput" class="input" placeholder="银行" /></div>

          <div class="field">
            <label class="field-label">选股条件（AND 组合，至少选 1 项）</label>
            <div class="stack" style="gap:4px">
              <div v-for="c in criteriaDefs" :key="c.name" class="crit-item" :class="{ active: criteria.includes(c.name) }">
                <label class="checkbox">
                  <input type="checkbox" :checked="criteria.includes(c.name)" @change="toggleCriterion(c.name)" />
                  <span>{{ c.label }}</span>
                </label>
                <div v-if="criteria.includes(c.name) && c.params?.length" class="crit-params">
                  <div v-for="p in c.params" :key="p.key" class="row" style="gap:4px">
                    <span class="tertiary" style="font-size:11px;width:74px">{{ p.label }}</span>
                    <input v-model.number="params[p.key]" class="input mono" type="number" :step="p.step || 1" :min="p.min" :max="p.max" style="height:24px;width:74px" />
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="form-grid">
            <div class="field"><label class="field-label">最低评分（0-100）</label><input v-model="minScore" class="input mono" type="number" min="0" max="100" placeholder="不限" /></div>
            <div class="field"><label class="field-label">周期</label><select v-model="period" class="select"><option value="day">日线</option><option value="week">周线</option><option value="60min">60分</option></select></div>
            <div class="field"><label class="field-label">回看根数</label><input v-model.number="count" class="input mono" type="number" min="30" max="500" /></div>
            <div class="field"><label class="field-label">节流延迟 ms</label><input v-model.number="delayMs" class="input mono" type="number" min="0" max="5000" step="100" /></div>
          </div>
          <label class="checkbox">
            <input v-model="onlyHot" type="checkbox" />
            <span>仅热点环境（大盘普跌时抑制做多命中）</span>
          </label>
          <div class="muted" style="font-size:11.5px">当前大盘：{{ market.mood }}<span v-if="onlyHot && /普跌/.test(market.mood)" class="warn"> · 环境冷，命中将被门控</span></div>

          <div class="divider"></div>
          <button class="btn btn-primary" :disabled="!criteria.length || running" @click="runScan">{{ running ? '扫描中…' : '开始扫描' }}</button>
          <div class="divider"></div>
          <div class="row" style="gap:6px">
            <input v-model="presetName" class="input grow" placeholder="预设名称" />
            <button class="btn btn-sm" :disabled="!presetName.trim() || !criteria.length" @click="savePreset">保存预设</button>
          </div>
          <div v-for="s in savedScans" :key="s.id" class="row" style="gap:6px">
            <button class="btn btn-xs btn-ghost grow" style="justify-content:flex-start" @click="loadPreset(s)">{{ s.name }}</button>
            <button class="btn btn-xs btn-ghost" @click="deletePreset(s)"><Trash2 :size="12" /></button>
          </div>
        </div>
      </aside>

      <section class="panel scanner-results">
        <div class="panel-head">
          <span class="panel-title">扫描结果</span>
          <span v-if="result" class="badge accent">命中 {{ result.passedCount }} / {{ result.poolCount }}</span>
          <span v-if="result?.skippedCount" class="badge warn">跳过 {{ result.skippedCount }}</span>
          <span v-if="result?.gate?.enabled" class="badge" :class="result.gate.marketCold ? 'warn' : 'success'">{{ result.gate.marketCold ? '环境门控已抑制' : '环境允许' }}</span>
          <div class="spacer"></div>
          <span v-if="result" class="tertiary" style="font-size:11px">{{ result.criteria.map(c => c.label).join(' + ') }} · {{ fmtDateTime(typeof result.asOf === 'number' ? result.asOf : Date.parse(result.asOf)) }}</span>
          <button v-if="result?.results?.length" class="btn btn-xs" @click="addAll">全部加入自选</button>
        </div>
        <div class="panel-body">
          <div v-if="error" class="error-banner">{{ error }}</div>
          <div v-if="running" class="empty-state">正在扫描 {{ estimateCount }} 只股票，请稍候…（每只节流 {{ delayMs }}ms）</div>
          <div v-else-if="!result" class="empty-state">
            <div class="title">配置条件后开始扫描</div>
            <div>条件之间为 AND；结果基于缓存优先的 K 线数据，可对命中股一键加入自选。</div>
          </div>
          <template v-else>
            <div v-if="!result.results.length" class="empty-state"><div class="title">没有股票满足当前条件</div><div>可放宽条件：减少条件、降低最低评分或加大回看根数</div></div>
            <div v-else class="dt-wrap">
              <table class="dt">
                <thead>
                  <tr><th>股票</th><th class="num">收盘</th><th class="num">评分</th><th>信号</th><th class="num">涨跌%</th><th class="num">换手%</th><th class="num">量比</th><th class="num">PE</th><th>命中条件</th><th class="num">支撑</th><th class="num">压力</th><th>30日</th><th class="num">操作</th></tr>
                </thead>
                <tbody>
                  <tr v-for="r in result.results" :key="r.code">
                    <td><div class="row" style="gap:6px"><span class="mono">{{ r.code }}</span><router-link :to="`/stock/${r.code}`">{{ r.name }}</router-link></div></td>
                    <td class="num mono">{{ fmtPriceFor(r.close, r.code) }}</td>
                    <td class="num mono"><span :class="r.score >= 60 ? 'up' : r.score <= 40 ? 'down' : ''">{{ r.score ?? '—' }}</span></td>
                    <td><span class="badge">{{ r.signal || '—' }}</span></td>
                    <td class="num mono" :class="tone(r.valuation?.pct)">{{ fmtPct(r.valuation?.pct) }}</td>
                    <td class="num mono">{{ r.valuation?.turnoverRate != null ? fmtNum(r.valuation.turnoverRate) + '%' : '—' }}</td>
                    <td class="num mono">{{ fmtNum(r.valuation?.volumeRatio) }}</td>
                    <td class="num mono">{{ fmtNum(r.valuation?.pe) }}</td>
                    <td><div class="row wrap" style="gap:3px;max-width:260px"><span v-for="(m, i) in r.criteria" :key="i" class="badge accent" style="height:18px;font-size:10.5px">{{ m.label }}{{ m.detail ? '(' + m.detail + ')' : '' }}</span></div></td>
                    <td class="num mono">{{ fmtPriceFor(r.support, r.code) }}</td>
                    <td class="num mono">{{ fmtPriceFor(r.resistance, r.code) }}</td>
                    <td><Sparkline v-if="r.sparkValues?.length" :values="r.sparkValues" :width="60" :height="20" /></td>
                    <td class="num">
                      <div class="row" style="gap:4px;justify-content:flex-end">
                        <button class="btn btn-xs" @click="addOne(r)">＋自选</button>
                        <button class="btn btn-xs btn-ghost" @click="$router.push(`/stock/${r.code}`)">详情</button>
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div v-if="result.skipped?.length" class="muted" style="margin-top:8px;font-size:11.5px">跳过：{{ result.skipped.map(s => `${s.code}(${s.error || '无数据'})`).join('，') }}</div>
          </template>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted } from 'vue';
import { RefreshCw, Trash2 } from 'lucide-vue-next';
import Sparkline from '@/components/Sparkline.vue';
import { api } from '@/api/rest';
import { useAppStore } from '@/stores/app';
import { useQuotesStore } from '@/stores/quotes';
import { useMarketStore } from '@/stores/market';
import { fmtPrice, fmtPriceFor, fmtPct, fmtNum, fmtDateTime, tone } from '@/composables/useFormat';

const app = useAppStore();
const quotes = useQuotesStore();
const market = useMarketStore();

const criteriaDefs = [
  { name: 'ma-bull', label: '均线多头排列 (MA5>10>20>60)' },
  { name: 'ma-cross-up', label: 'MA5 上穿 MA20', params: [{ key: 'lookback', label: '回看根数', min: 1, max: 20 }] },
  { name: 'macd-golden', label: 'MACD 金叉（柱负转正）', params: [{ key: 'lookback', label: '回看根数', min: 1, max: 20 }] },
  { name: 'macd-bull', label: 'MACD 多头（DIF>0 且柱>0）' },
  { name: 'rsi-oversold', label: 'RSI6 超卖', params: [{ key: 'oversold', label: '阈值', min: 5, max: 50 }] },
  { name: 'rsi-overbought', label: 'RSI6 超买', params: [{ key: 'overbought', label: '阈值', min: 50, max: 95 }] },
  { name: 'kdj-golden', label: 'KDJ 金叉', params: [{ key: 'lookback', label: '回看根数', min: 1, max: 20 }] },
  { name: 'volume-break', label: '放量突破 N 日新高', params: [{ key: 'breakN', label: 'N 日', min: 5, max: 120 }, { key: 'volumeRatio', label: '量比阈值', min: 0.5, max: 10, step: 0.1 }] },
  { name: 'atr-range', label: 'ATR% 波动区间', params: [{ key: 'atrMin', label: '下限%', min: 0, max: 20, step: 0.5 }, { key: 'atrMax', label: '上限%', min: 0.5, max: 30, step: 0.5 }] },
  { name: 'pattern', label: '近 N 根出现看多形态', params: [{ key: 'lookback', label: '回看根数', min: 1, max: 20 }] },
  { name: 'score-gt', label: '综合评分 ≥ N', params: [{ key: 'scoreThreshold', label: '评分', min: 0, max: 100 }] },
];

const poolSource = ref<'watchlist' | 'codes' | 'universe'>('watchlist');
const codesInput = ref('');
const universeInput = ref('');
const criteria = ref<string[]>(['macd-golden']);
const params = reactive<any>({ lookback: 5, oversold: 30, overbought: 70, breakN: 20, volumeRatio: 1.5, atrMin: 1, atrMax: 6, scoreThreshold: 60 });
const minScore = ref('');
const onlyHot = ref(false);
const period = ref('day');
const count = ref(250);
const delayMs = ref(500);
const running = ref(false);
const error = ref('');
const result = ref<any>(null);
const presetName = ref('');
const savedScans = ref<any[]>([]);

const estimateCount = ref(0);

function toggleCriterion(name: string) {
  const i = criteria.value.indexOf(name);
  if (i >= 0) criteria.value.splice(i, 1);
  else criteria.value.push(name);
}
function resetCriteria() {
  criteria.value = ['macd-golden'];
  Object.assign(params, { lookback: 5, oversold: 30, overbought: 70, breakN: 20, volumeRatio: 1.5, atrMin: 1, atrMax: 6, scoreThreshold: 60 });
  minScore.value = ''; onlyHot.value = false; period.value = 'day'; count.value = 250; delayMs.value = 500;
  poolSource.value = 'watchlist'; codesInput.value = ''; universeInput.value = '';
}
async function runScan() {
  if (!criteria.value.length) return;
  running.value = true; error.value = '';
  try {
    const body: any = {
      criteria: criteria.value, pool: 'watchlist', period: period.value, count: count.value, delayMs: delayMs.value,
      onlyHot: onlyHot.value, lookback: params.lookback, oversold: params.oversold, overbought: params.overbought,
      breakN: params.breakN, volumeRatio: params.volumeRatio, atrMin: params.atrMin, atrMax: params.atrMax,
      scoreThreshold: params.scoreThreshold,
    };
    if (minScore.value !== '' && minScore.value != null) body.minScore = Number(minScore.value);
    if (poolSource.value === 'codes') { body.codes = codesInput.value; }
    if (poolSource.value === 'universe') { body.universe = universeInput.value.trim(); }
    const r = await api.post('/scan', body);
    result.value = r;
    app.toast({ level: 'success', title: `扫描完成：命中 ${r.passedCount} / ${r.poolCount}` });
  } catch (e: any) { error.value = e.message || '扫描失败'; }
  finally { running.value = false; }
}
async function loadSaved() {
  try { savedScans.value = await api.get('/scans/saved'); } catch (e) { savedScans.value = []; }
}
async function savePreset() {
  if (!presetName.value.trim()) return;
  try {
    await api.post('/scans/saved', {
      name: presetName.value.trim(),
      criteria: criteria.value,
      pool: { source: poolSource.value, codes: codesInput.value, universe: universeInput.value },
      params: { ...params, minScore: minScore.value, onlyHot: onlyHot.value, period: period.value, count: count.value, delayMs: delayMs.value },
    });
    presetName.value = '';
    await loadSaved();
    app.toast({ level: 'success', title: '预设已保存' });
  } catch (e: any) { app.toast({ level: 'warn', title: '保存失败', message: e.message }); }
}
function loadPreset(s: any) {
  criteria.value = Array.isArray(s.criteria) ? s.criteria.slice() : [];
  poolSource.value = s.pool?.source || 'watchlist';
  codesInput.value = s.pool?.codes || '';
  universeInput.value = s.pool?.universe || '';
  if (s.params) {
    const { minScore: ms, onlyHot: oh, period: p, count: c, delayMs: d, ...rest } = s.params;
    Object.assign(params, rest);
    if (ms != null) minScore.value = ms;
    if (oh != null) onlyHot.value = !!oh;
    if (p) period.value = p;
    if (c) count.value = c;
    if (d != null) delayMs.value = d;
  }
  presetName.value = s.name;
}
async function deletePreset(s: any) {
  if (!window.confirm(`删除预设「${s.name}」？`)) return;
  try { await api.del(`/scans/saved/${s.id}`); await loadSaved(); } catch (e) { /* ignore */ }
}
async function addOne(r: any) {
  try {
    await api.post('/watchlist', { code: r.code, name: r.name });
    app.toast({ level: 'success', title: `已加入自选 ${r.code} ${r.name || ''}` });
    quotes.reload();
  } catch (e: any) { app.toast({ level: 'info', title: '加入失败', message: e.message }); }
}
async function addAll() {
  if (!result.value?.results?.length) return;
  if (!window.confirm(`将 ${result.value.results.length} 只命中股票加入自选？`)) return;
  let ok = 0;
  for (const r of result.value.results) {
    try { await api.post('/watchlist', { code: r.code, name: r.name }); ok++; } catch (e) { /* 已在自选等 */ }
  }
  app.toast({ level: 'success', title: `已加入自选 ${ok} 只` });
  quotes.reload();
}
onMounted(() => {
  loadSaved();
  if (!market.market) market.loadAll();
  const q = new URLSearchParams(window.location.search).get('codes');
  if (q) { poolSource.value = 'codes'; codesInput.value = q; }
});
</script>

<style scoped>
.scanner-layout { display: grid; grid-template-columns: 320px minmax(0, 1fr); gap: 10px; align-items: start; }
.scanner-config { position: sticky; top: 10px; max-height: calc(100vh - 110px); overflow: auto; }
.crit-item { padding: 5px 6px; border-radius: 4px; border: 1px solid transparent; }
.crit-item:hover { background: var(--bg-hover); }
.crit-item.active { background: var(--accent-muted); border-color: rgba(91, 141, 255, 0.25); }
.crit-params { margin: 6px 0 2px 20px; display: flex; flex-direction: column; gap: 4px; }
@media (max-width: 1023px) {
  .scanner-layout { grid-template-columns: 1fr; }
  .scanner-config { position: static; max-height: none; }
}
</style>
