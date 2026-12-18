<template>
  <div class="page">
    <div class="page-head">
      <h1 class="page-title">持仓与风控</h1>
      <span class="page-desc">台账 · 固化止损 · 组合画像 · 仓位计算</span>
      <div class="spacer"></div>
      <button class="btn btn-sm" @click="refreshAll"><RefreshCw :size="13" />刷新</button>
      <button class="btn btn-sm btn-primary" @click="openBuy()"><Plus :size="13" />建仓</button>
    </div>
    <div class="tabs" style="margin-bottom:10px">
      <button v-for="t in tabs" :key="t.key" class="tab" :class="{ active: tab === t.key }" @click="switchTab(t.key)">{{ t.label }}</button>
    </div>

    <!-- 持仓总览 -->
    <template v-if="tab === 'positions'">
      <div class="kpi-row">
        <div class="kpi-card"><div class="kpi-label">持仓数</div><div class="kpi-value">{{ positions.length }}</div><div class="kpi-sub">破位 {{ total.stopBrokenCount ?? 0 }} 只</div></div>
        <div class="kpi-card"><div class="kpi-label">总市值</div><div class="kpi-value">{{ fmtAmount(total.marketValue) }}</div><div class="kpi-sub">成本 {{ fmtAmount(total.cost) }}</div></div>
        <div class="kpi-card"><div class="kpi-label">浮动盈亏</div><div class="kpi-value" :class="tone(total.floatPnl)">{{ fmtSignedMoney(total.floatPnl) }}</div><div class="kpi-sub" :class="tone(total.floatPct)">{{ fmtPct(total.floatPct) }}</div></div>
        <div class="kpi-card"><div class="kpi-label">已实现盈亏</div><div class="kpi-value" :class="tone(total.realizedPnl)">{{ fmtSignedMoney(total.realizedPnl) }}</div><div class="kpi-sub">清仓/减仓累计</div></div>
        <div class="kpi-card"><div class="kpi-label">仓位占比</div><div class="kpi-value">{{ total.positionPct != null ? fmtNum(total.positionPct, 1) + '%' : '—' }}</div><div class="kpi-sub">账户资金 {{ capital ? fmtAmount(capital) : '未配置' }}</div></div>
        <div class="kpi-card"><div class="kpi-label">环境系数</div><div class="kpi-value">{{ env?.factor?.factor != null ? env.factor.factor.toFixed(1) : '—' }}</div><div class="kpi-sub">{{ env?.factor?.level || '—' }} · 总仓≤{{ env?.factor?.maxPositionPct ?? '—' }}%</div></div>
      </div>
      <div v-if="positionsData?.error" class="error-banner">{{ positionsData.error }}</div>
      <div class="panel">
        <div class="panel-head">
          <span class="panel-title">持仓明细</span>
          <span v-if="total.overCapCount" class="badge warn">超单票 20%：{{ total.overCapCount }} 只</span>
          <span v-if="total.overRiskCount" class="badge warn">超单笔风险 2%：{{ total.overRiskCount }} 只</span>
          <div class="spacer"></div>
          <span class="tertiary" style="font-size:11px">止损为建仓时固化值，不随行情漂移</span>
        </div>
        <div class="dt-wrap">
          <table class="dt">
            <thead>
              <tr>
                <th>股票</th><th class="num">数量</th><th class="num">成本</th><th class="num">现价</th><th class="num">市值</th>
                <th class="num">浮动盈亏</th><th class="num">浮盈亏%</th><th class="num">固化止损</th><th class="num">距止损</th>
                <th class="num">仓位%</th><th class="num">单笔风险</th><th class="num">违规天</th><th class="num">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="posLoading"><td colspan="13"><div class="empty-state">加载持仓…</div></td></tr>
              <tr v-else-if="!positions.length"><td colspan="13"><div class="empty-state"><div class="title">暂无持仓</div><div>点击「建仓」记录买入，建仓自动固化止损（支撑位与 ATR×2 取更远者）。</div><button class="btn btn-primary" @click="openBuy()">建仓</button></div></td></tr>
              <tr v-for="p in positions" :key="p.code" :class="p.stopBroken ? 'risk-critical' : p.capWarning || p.riskWarning ? 'risk-warn' : ''">
                <td><div class="row" style="gap:6px"><router-link :to="`/stock/${p.code}`" class="mono">{{ p.code }}</router-link><span class="muted">{{ p.name }}</span><span v-if="p.stopBroken" class="badge critical">破位</span></div></td>
                <td class="num mono">{{ p.qty }}</td>
                <td class="num mono">{{ fmtPriceFor(p.avgCost, p.code, p.market) }}</td>
                <td class="num mono" :class="tone(p.pct)">{{ fmtPriceFor(p.price, p.code, p.market) }} <span style="font-size:11px">{{ fmtPct(p.pct) }}</span></td>
                <td class="num mono">{{ fmtAmount(p.marketValue) }}</td>
                <td class="num mono" :class="tone(p.floatPnl)">{{ fmtSignedMoney(p.floatPnl) }}</td>
                <td class="num mono" :class="tone(p.floatPct)">{{ fmtPct(p.floatPct) }}</td>
                <td class="num mono" :class="p.stopBroken ? 'down' : ''">{{ p.stop != null ? fmtPriceFor(p.stop, p.code, p.market) : '未设' }}</td>
                <td class="num mono" :class="p.stopBroken ? 'down' : (p.stopDistPct != null && p.stopDistPct <= 2 ? 'warn' : '')">{{ p.stop == null ? '—' : p.stopBroken ? '破位' : fmtPct(p.stopDistPct, 1) }}</td>
                <td class="num mono" :class="p.capWarning ? 'warn' : ''">{{ p.positionPct != null ? fmtNum(p.positionPct, 1) + '%' : '—' }}</td>
                <td class="num mono" :class="p.riskWarning ? 'warn' : ''">{{ p.riskAmount != null ? fmtAmount(p.riskAmount) : '—' }}</td>
                <td class="num mono" :class="p.violationStreak ? 'down' : ''">{{ p.violationStreak || 0 }}</td>
                <td class="num">
                  <div class="row" style="gap:4px;justify-content:flex-end">
                    <button class="btn btn-xs" @click="openBuy(p)">加仓</button>
                    <button class="btn btn-xs" @click="openSell(p)">卖出</button>
                    <button class="btn btn-xs btn-ghost" @click="openStop(p)">改止损</button>
                    <button class="btn btn-xs btn-ghost" title="移除持仓（流水保留）" @click="removePos(p)"><Trash2 :size="12" /></button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>

    <!-- 组合风控 -->
    <template v-else-if="tab === 'risk'">
      <div class="grid-2" style="grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);align-items:start">
        <div class="stack">
          <div class="panel">
            <div class="panel-head">
              <span class="panel-title">组合风险画像</span>
              <span class="badge">{{ risk?.weightsMode || '—' }}</span>
              <div class="spacer"></div>
              <button class="btn btn-sm" @click="loadRisk(true)" :disabled="riskLoading"><RefreshCw :size="13" />{{ riskLoading ? '计算中…' : '重新计算' }}</button>
            </div>
            <div class="panel-body">
              <div v-if="riskError" class="error-banner">{{ riskError }}</div>
              <div v-if="!risk" class="empty-state">{{ riskLoading ? '正在计算组合风险（需日K缓存）…' : '点击重新计算加载组合画像' }}</div>
              <template v-else>
                <div v-if="risk.skipped?.length" class="warn-banner">跳过（日K不足/无缓存）：{{ risk.skipped.join(', ') }}</div>
                <div v-if="(risk.codes || []).length < 2" class="info-banner">有效独立标的不足（当前 {{ (risk.codes || []).length }} 只），相关矩阵不适用。</div>
                <div class="kpi-row" v-else>
                  <div class="kpi-card"><div class="kpi-label">有效独立标的</div><div class="kpi-value">{{ risk.metrics?.effectiveBets != null ? fmtNum(risk.metrics.effectiveBets, 2) : '—' }}</div><div class="kpi-sub">/ {{ risk.codes.length }} 只</div></div>
                  <div class="kpi-card"><div class="kpi-label">平均两两相关</div><div class="kpi-value" :class="(risk.metrics?.avgCorr || 0) >= 0.5 ? 'warn' : ''">{{ risk.metrics?.avgCorr != null ? fmtNum(risk.metrics.avgCorr, 3) : '—' }}</div><div class="kpi-sub">窗口 {{ risk.window?.n ?? '—' }} 交易日</div></div>
                  <div class="kpi-card"><div class="kpi-label">组合年化波动</div><div class="kpi-value">{{ risk.metrics?.portVolAnnPct != null ? fmtNum(risk.metrics.portVolAnnPct) + '%' : '—' }}</div><div class="kpi-sub">日波动 {{ risk.metrics?.portVolDailyPct != null ? fmtNum(risk.metrics.portVolDailyPct) + '%' : '—' }}</div></div>
                  <div class="kpi-card"><div class="kpi-label">集中度 HHI</div><div class="kpi-value" :class="(risk.metrics?.herfindahl || 0) > 0.3 ? 'warn' : ''">{{ risk.metrics?.herfindahl != null ? fmtNum(risk.metrics.herfindahl, 3) : '—' }}</div><div class="kpi-sub">越接近 1 越集中</div></div>
                </div>
                <div v-if="riskFlags.length" class="stack" style="gap:4px;margin:8px 0">
                  <div v-for="(f, i) in riskFlags" :key="i" class="row" style="gap:6px;font-size:12px"><AlertTriangle :size="12" :class="f.level === 'critical' ? 'down' : 'warn'" /><span>{{ f.text }}</span></div>
                </div>
                <div v-if="(risk.codes || []).length >= 2" class="section-title">相关系数矩阵（蓝=负相关，橙=正相关；|ρ|≥0.7 描边）</div>
                <CorrelationHeatmap v-if="(risk.codes || []).length >= 2" :codes="risk.codes" :corr="risk.corr" :names="riskNames" />
                <div v-if="(risk.codes || []).length >= 1" class="dt-wrap" style="margin-top:10px">
                  <table class="dt">
                    <thead><tr><th>代码</th><th>名称</th><th class="num">权重</th><th class="num">区间涨跌</th><th class="num">年化波动</th><th class="num">ATR%</th><th class="num">均相关</th></tr></thead>
                    <tbody>
                      <tr v-for="c in risk.codes" :key="c">
                        <td class="mono">{{ c }}</td><td>{{ risk.perCode?.[c]?.name || riskNames[c] || '—' }}</td>
                        <td class="num mono">{{ risk.perCode?.[c]?.weight != null ? fmtNum(risk.perCode[c].weight * 100, 1) + '%' : '—' }}</td>
                        <td class="num mono" :class="tone(risk.perCode?.[c]?.retPct)">{{ fmtPct(risk.perCode?.[c]?.retPct) }}</td>
                        <td class="num mono">{{ risk.perCode?.[c]?.volAnnPct != null ? fmtNum(risk.perCode[c].volAnnPct) + '%' : '—' }}</td>
                        <td class="num mono">{{ risk.perCode?.[c]?.atrPct != null ? fmtNum(risk.perCode[c].atrPct) + '%' : '—' }}</td>
                        <td class="num mono">{{ risk.perCode?.[c]?.avgCorrToOthers != null ? fmtNum(risk.perCode[c].avgCorrToOthers, 3) : '—' }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </template>
            </div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head"><span class="panel-title">仓位计算器</span><span class="page-desc">止损额 → 建议股数 + 盈亏比</span></div>
          <div class="panel-body stack">
            <div class="form-grid">
              <div class="field"><label class="field-label">股票代码</label><input v-model="calcForm.code" class="input mono" placeholder="600519" /></div>
              <div class="field"><label class="field-label">本笔风险额（元）</label><input v-model.number="calcForm.risk" class="input mono" type="number" /></div>
              <div class="field"><label class="field-label">止损价（留空自动）</label><input v-model="calcForm.stop" class="input mono" type="number" step="any" :placeholder="calcPlaceholder" /></div>
              <div class="field"><label class="field-label">目标价（留空取压力）</label><input v-model="calcForm.target" class="input mono" type="number" step="any" :placeholder="calcPlaceholder" /></div>
              <div class="field"><label class="field-label">买入价（留空现价）</label><input v-model="calcForm.price" class="input mono" type="number" step="any" :placeholder="calcPlaceholder" /></div>
              <div class="field"><label class="field-label">ATR 倍数</label><input v-model.number="calcForm.atrMult" class="input mono" type="number" step="0.5" /></div>
            </div>
            <div class="row">
              <button class="btn btn-primary" :disabled="calcLoading || !calcForm.code.trim()" @click="runCalc">{{ calcLoading ? '计算中…' : '计算仓位' }}</button>
              <span class="muted" style="font-size:11.5px">账户资金 {{ capital ? fmtAmount(capital) : '未配置（可在设置→账户填写）' }}</span>
            </div>
            <div v-if="calcError" class="error-banner" style="margin:0">{{ calcError }}</div>
            <template v-if="calcResult">
              <div class="divider"></div>
              <div class="row" style="gap:8px"><b>{{ calcResult.code }} {{ calcResult.name }}</b><span class="badge">按 {{ calcResult.period }} K</span></div>
              <div class="dt-wrap">
                <table class="dt">
                  <tbody>
                    <tr><td class="muted">买入价（收盘）</td><td class="num mono">{{ fmtPriceFor(calcResult.price, calcResult.code) }}</td></tr>
                    <tr><td class="muted">ATR14</td><td class="num mono">{{ fmtPriceFor(calcResult.atrValue, calcResult.code) }}（{{ fmtNum(calcResult.atrPct) }}%）</td></tr>
                    <tr><td class="muted">止损价</td><td class="num mono down">{{ fmtPriceFor(calcResult.stopPrice, calcResult.code) }}（{{ calcResult.stopSource }}，-{{ fmtNum(calcResult.stopDistPct, 1) }}%）</td></tr>
                    <tr><td class="muted">目标价</td><td class="num mono">{{ calcResult.targetPrice != null ? fmtPriceFor(calcResult.targetPrice, calcResult.code) + '（' + calcResult.targetSource + '，+' + fmtNum(calcResult.upsidePct, 1) + '%）' : '—' }}</td></tr>
                    <tr><td class="muted">盈亏比</td><td class="num mono" :class="calcResult.riskReward >= 2 ? 'up' : calcResult.riskReward < 1 ? 'down' : ''">{{ calcResult.riskReward != null ? fmtNum(calcResult.riskReward, 2) + '（' + calcResult.rrGrade + '）' : '—' }}</td></tr>
                    <tr><td class="muted">建议股数</td><td class="num mono">{{ calcResult.feasible ? `${calcResult.shares} 股（${calcResult.lots} 手）` : '—' }}</td></tr>
                    <tr><td class="muted">建议仓位</td><td class="num mono">{{ calcResult.feasible ? fmtAmount(calcResult.positionValue) : '—' }}</td></tr>
                    <tr><td class="muted">占总资金</td><td class="num mono">{{ calcResult.capitalPct != null ? fmtNum(calcResult.capitalPct, 1) + '%' : '—' }}</td></tr>
                  </tbody>
                </table>
              </div>
              <div v-if="calcResult.warning" class="warn-banner" style="margin:0">{{ calcResult.warning }}</div>
              <div v-if="calcResult.envAdjusted" class="warn-banner" style="margin:0">{{ calcResult.envAdjusted.note }}（{{ calcResult.envAdjusted.reason }}）</div>
              <div class="row">
                <button class="btn btn-sm btn-primary" @click="openBuyFromCalc">按此参数建仓</button>
              </div>
              <div class="tertiary" style="font-size:11px">盈亏比 ≥ 2 才值得动手；首仓 1/3 分批，浮盈后止损上移到成本线。</div>
            </template>
          </div>
        </div>
      </div>
    </template>

    <!-- 交易流水 -->
    <template v-else-if="tab === 'trades'">
      <div class="panel">
        <div class="panel-head" style="gap:8px;flex-wrap:wrap">
          <span class="panel-title">交易流水</span>
          <input v-model="tradeFilter.code" class="input mono" style="width:120px;height:28px" placeholder="代码筛选" @keydown.enter="loadTrades" />
          <input v-model="tradeFilter.start" class="input" type="date" style="height:28px" @change="loadTrades" />
          <span class="tertiary">~</span>
          <input v-model="tradeFilter.end" class="input" type="date" style="height:28px" @change="loadTrades" />
          <div class="spacer"></div>
          <button class="btn btn-sm" @click="exportTradesCsv">导出 CSV</button>
          <button class="btn btn-sm" @click="loadTrades"><RefreshCw :size="13" />刷新</button>
        </div>
        <div class="dt-wrap">
          <table class="dt">
            <thead><tr><th>日期</th><th>代码</th><th>名称</th><th>方向</th><th class="num">数量</th><th class="num">价格</th><th class="num">金额</th><th class="num">费用</th><th>备注</th></tr></thead>
            <tbody>
              <tr v-if="!trades.length"><td colspan="9"><div class="empty-state">暂无交易记录</div></td></tr>
              <tr v-for="t in trades" :key="t.id">
                <td class="mono">{{ String(t.date).slice(0, 10) }}</td>
                <td class="mono"><router-link :to="`/stock/${t.code}`">{{ t.code }}</router-link></td>
                <td>{{ t.name }}</td>
                <td><span class="badge" :class="t.action === 'buy' ? 'up' : 'down'">{{ t.action === 'buy' ? '买入' : '卖出' }}</span></td>
                <td class="num mono">{{ t.qty }}</td>
                <td class="num mono">{{ fmtPriceFor(t.price, t.code) }}</td>
                <td class="num mono">{{ fmtAmount(t.qty * t.price) }}</td>
                <td class="num mono">{{ fmtPrice(t.fee) }}</td>
                <td class="muted">{{ t.note || '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>

    <TradeModal v-model="buyOpen" mode="buy" :code="tradeTarget?.code || ''" :name="tradeTarget?.name || ''" :default-price="tradeTarget?.price" :is-add="!tradeTarget?.heldInBook" @done="onTradeDone" />
    <TradeModal v-model="sellOpen" mode="sell" :code="sellTarget?.code || ''" :name="sellTarget?.name || ''" :default-price="sellTarget?.price" :default-qty="sellTarget?.qty" @done="onTradeDone" />
    <Modal v-model="stopOpen" title="修改固化止损" :width="380">
      <template v-if="stopTarget">
        <div class="muted" style="margin-bottom:8px">{{ stopTarget.code }} {{ stopTarget.name }} · 当前止损 {{ fmtPriceFor(stopTarget.stop, stopTarget.code, stopTarget.market) }} · 现价 {{ fmtPriceFor(stopTarget.price, stopTarget.code, stopTarget.market) }}</div>
        <input v-model="stopValue" class="input mono" type="number" step="any" placeholder="新止损价（支持 3 位小数）" />
        <div class="muted" style="font-size:11.5px;margin-top:6px">修改止损会重置该持仓的连续违规天数。浮盈后可将止损上移至成本线。</div>
      </template>
      <template #footer>
        <button class="btn" @click="stopOpen = false">取消</button>
        <button class="btn btn-primary" @click="saveStop">保存止损</button>
      </template>
    </Modal>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { RefreshCw, Plus, Trash2, AlertTriangle } from 'lucide-vue-next';
import TradeModal from '@/components/TradeModal.vue';
import Modal from '@/components/Modal.vue';
import CorrelationHeatmap from '@/charts/CorrelationHeatmap.vue';
import { api } from '@/api/rest';
import { useAppStore } from '@/stores/app';
import { useQuotesStore } from '@/stores/quotes';
import { useMarketStore } from '@/stores/market';
import { fmtAmount, fmtPrice, fmtPriceFor, priceDigits, fmtPct, fmtNum, fmtSignedMoney, tone } from '@/composables/useFormat';

const app = useAppStore();
const quotes = useQuotesStore();
const market = useMarketStore();
const tab = ref(new URLSearchParams(window.location.search).get('view') || 'positions');
const tabs = [{ key: 'positions', label: '持仓总览' }, { key: 'risk', label: '组合风控' }, { key: 'trades', label: '交易流水' }];

const positionsData = ref<any>(null);
const posLoading = ref(false);
const positions = computed(() => positionsData.value?.positions || []);
const total = computed(() => positionsData.value?.total || {});
const capital = computed(() => positionsData.value?.capital || null);
const env = computed(() => market.environment || null);

const risk = ref<any>(null);
const riskLoading = ref(false);
const riskError = ref('');
const riskNames = computed(() => {
  const m: Record<string, string> = {};
  for (const c of risk.value?.codes || []) m[c] = risk.value?.perCode?.[c]?.name || c;
  return m;
});
const riskFlags = computed(() => {
  const flags: any[] = [];
  const r = risk.value; if (!r) return flags;
  for (const p of r.metrics?.overweight || []) flags.push({ level: 'critical', text: `单票超仓：${p} ${riskNames.value[p] || ''} 权重 ${fmtNum((r.perCode?.[p]?.weight || 0) * 100, 1)}% 超过 20%` });
  for (const hp of r.highCorrPairs || []) flags.push({ level: 'warn', text: `高相关：${hp.a} × ${hp.b} ρ=${fmtNum(hp.r, 3)}，同向风险重复，最好只留一只` });
  return flags;
});

// 仓位计算
const calcForm = ref({ code: '', risk: 5000, stop: '', target: '', price: '', atrMult: 2 });
const calcPlaceholder = computed(() => priceDigits(calcForm.value.code) === 3 ? '自动（3 位小数）' : '自动');
const calcLoading = ref(false);
const calcError = ref('');
const calcResult = ref<any>(null);

// 交易弹窗
const buyOpen = ref(false); const sellOpen = ref(false); const stopOpen = ref(false);
const tradeTarget = ref<any>(null); const sellTarget = ref<any>(null); const stopTarget = ref<any>(null); const stopValue = ref('');

// 流水
const trades = ref<any[]>([]);
const tradeFilter = ref({ code: '', start: '', end: '' });

async function loadPositions() {
  const showLoading = !positionsData.value;
  if (showLoading) posLoading.value = true;
  try { positionsData.value = await api.get('/positions'); }
  catch (e: any) {
    if (!positionsData.value) positionsData.value = { positions: [], total: {}, error: e.message };
  }
  finally { if (showLoading) posLoading.value = false; }
}
async function loadRisk(force = false) {
  if (risk.value && !force && !riskLoading.value) return;
  riskLoading.value = true; riskError.value = '';
  try { risk.value = await api.get('/portfolio/risk', { count: 120, refresh: force ? 1 : undefined }); }
  catch (e: any) { riskError.value = e.message; risk.value = null; }
  finally { riskLoading.value = false; }
}
async function loadTrades() {
  try {
    trades.value = await api.get('/trades', { code: tradeFilter.value.code.trim() || undefined, startDate: tradeFilter.value.start || undefined, endDate: tradeFilter.value.end || undefined });
  } catch (e: any) { trades.value = []; }
}
async function refreshAll() {
  await loadPositions();
  if (tab.value === 'risk') await loadRisk(true);
  if (tab.value === 'trades') await loadTrades();
  market.loadAll();
}
function switchTab(t: string) {
  tab.value = t;
  window.history.replaceState({}, '', `/portfolio?view=${t}`);
  if (t === 'risk') loadRisk(false);
  if (t === 'trades') loadTrades();
}
function openBuy(p?: any) {
  tradeTarget.value = p ? { code: p.code, name: p.name, price: p.price, heldInBook: true } : { code: '', name: '', price: null, heldInBook: false };
  buyOpen.value = true;
}
function openBuyFromCalc() {
  const r = calcResult.value; if (!r) return;
  tradeTarget.value = { code: r.code, name: r.name, price: r.price, heldInBook: false };
  buyOpen.value = true;
}
function openSell(p: any) { sellTarget.value = p; sellOpen.value = true; }
function openStop(p: any) { stopTarget.value = p; stopValue.value = p.stop != null ? String(p.stop) : ''; stopOpen.value = true; }
async function saveStop() {
  if (!stopTarget.value) return;
  if (!(Number(stopValue.value) > 0)) { app.toast({ level: 'warn', title: '请输入正数止损价' }); return; }
  try {
    await api.patch(`/positions/${stopTarget.value.code}/stop`, { stop: Number(stopValue.value) });
    app.toast({ level: 'success', title: `已固化止损 ${stopTarget.value.code} → ${fmtPriceFor(Number(stopValue.value), stopTarget.value.code, stopTarget.value.market)}` });
    stopOpen.value = false;
    await loadPositions();
    quotes.reload();
  } catch (e: any) { app.toast({ level: 'warn', title: '修改失败', message: e.message }); }
}
async function removePos(p: any) {
  if (!window.confirm(`移除持仓 ${p.code} ${p.name}？仅移除持仓记录，自选与交易流水保留。`)) return;
  try {
    await api.del(`/positions/${p.code}`);
    app.toast({ level: 'success', title: `已移除持仓 ${p.code}` });
    await loadPositions();
    quotes.reload();
  } catch (e: any) { app.toast({ level: 'warn', title: '移除失败', message: e.message }); }
}
async function onTradeDone() {
  await loadPositions();
  quotes.reload();
  if (tab.value === 'trades') await loadTrades();
}
async function runCalc() {
  calcLoading.value = true; calcError.value = '';
  try {
    const b: any = { code: calcForm.value.code.trim(), risk: Number(calcForm.value.risk), atrMult: Number(calcForm.value.atrMult) };
    if (calcForm.value.stop !== '') b.stop = Number(calcForm.value.stop);
    if (calcForm.value.target !== '') b.target = Number(calcForm.value.target);
    if (calcForm.value.price !== '') b.price = Number(calcForm.value.price);
    calcResult.value = await api.post('/position/calc', b);
  } catch (e: any) { calcError.value = e.message; calcResult.value = null; }
  finally { calcLoading.value = false; }
}
function exportTradesCsv() {
  const header = '日期,代码,名称,方向,数量,价格,金额,费用,备注';
  const rows = trades.value.map(t => [String(t.date).slice(0, 10), t.code, t.name, t.action === 'buy' ? '买入' : '卖出', t.qty, t.price, t.qty * t.price, t.fee, (t.note || '').replace(/,/g, '；')].join(','));
  const blob = new Blob([header + '\n' + rows.join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = `trades-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

let refreshTimer: number | null = null;
onMounted(async () => {
  const codeFromQuery = new URLSearchParams(window.location.search).get('code');
  if (codeFromQuery) calcForm.value.code = codeFromQuery;
  if (!market.environment) market.loadAll();
  await loadPositions();
  switchTab(tab.value);
  // 盘中随行情缓慢刷新持仓估值（20s）
  refreshTimer = window.setInterval(() => { if (!document.hidden && tab.value === 'positions') loadPositions(); }, 20000);
});
onBeforeUnmount(() => { if (refreshTimer) clearInterval(refreshTimer); });
</script>
