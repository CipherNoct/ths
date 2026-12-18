<template>
  <div class="page detail-page">
    <div class="page-head">
      <button class="btn btn-sm btn-ghost" @click="goBack">← 返回</button>
      <div class="row" style="gap:8px">
        <h1 class="page-title">{{ quoteName }}</h1>
        <span class="mono muted" style="font-size:13px">{{ code }}</span>
        <span v-if="marketLabel" class="badge">{{ marketLabel }}</span>
        <span v-if="analysisData" class="badge" :class="gradeBadge(signalGrade)">{{ signalLabel }} · {{ scoreTotal }}分</span>
        <span v-if="position" class="badge accent">持仓 {{ position.qty }} 股</span>
        <span v-if="isBoard" class="badge warn">板块指数 · 不可当个股买</span>
      </div>
      <div class="spacer"></div>
      <button class="btn btn-sm" @click="toggleWatch">{{ inWatchlist ? '已自选 · 移除' : '＋ 加入自选' }}</button>
      <button class="btn btn-sm btn-primary" @click="openTrade('buy')">{{ position ? '加仓' : '建仓' }}</button>
      <button v-if="position" class="btn btn-sm" @click="openTrade('sell')">减仓/卖出</button>
      <button class="btn btn-sm" @click="refreshAll(true)"><RefreshCw :size="13" />刷新</button>
    </div>

    <div v-if="error" class="error-banner"><AlertTriangle :size="14" /> {{ error }} <button class="btn btn-xs" @click="refreshAll(true)">重试</button></div>

    <!-- 报价头 -->
    <div class="panel quote-head" style="margin-bottom:10px">
      <div class="quote-main">
        <div class="row" style="gap:10px;align-items:baseline;flex-wrap:wrap">
          <div class="price-big mono" :class="[tone(q?.pct), priceFlash ? 'flash-' + priceFlash : '']">{{ pf(q?.price) }}</div>
          <div class="chg-pill" :class="tone(q?.pct)">
            <span class="mono">{{ fmtSigned(q?.change, pDigits) }}</span>
            <span class="mono">{{ fmtPct(q?.pct) }}</span>
          </div>
        </div>
        <div class="row wrap" style="gap:6px;margin-top:7px">
          <span v-if="q?.source || analysisData?.source" class="badge">来源 {{ (q?.source || analysisData?.source) === 'direct' ? '直连' : 'Bridge' }}{{ q?.asOf ? ' · ' + q.asOf : '' }}</span>
          <span v-if="q?.stale" class="badge warn">行情陈旧</span>
          <span v-if="liveRow && (app.phase === 'am' || app.phase === 'pm' || app.phase === 'auction')" class="badge success"><span class="b-dot"></span>实时</span>
        </div>
      </div>
      <div class="quote-grid mono">
        <div v-for="f in quoteFields" :key="f.label"><span>{{ f.label }}</span><b :class="f.cls || ''">{{ f.value }}</b></div>
      </div>
    </div>

    <div class="detail-layout">
      <div class="detail-left">
        <div class="chart-card" :class="{ fullscreen }">
          <div class="chart-head">
            <div class="segmented">
              <button v-for="p in periods" :key="p.key" :class="{ active: chartMode === p.key }" @click="setMode(p.key)">{{ p.label }}</button>
            </div>
            <template v-if="chartMode !== 'intraday'">
              <select v-model="adjust" class="select" style="height:26px;font-size:12px" @change="loadAnalyze(false)">
                <option value="forward">前复权</option>
                <option value="none">不复权</option>
                <option value="backward">后复权</option>
              </select>
              <button class="chip" :class="{ active: showMA }" @click="showMA = !showMA">MA</button>
              <button class="chip" :class="{ active: showBOLL }" @click="showBOLL = !showBOLL">BOLL</button>
              <button class="chip" :class="{ active: showSR }" @click="showSR = !showSR">支撑压力</button>
              <div class="segmented">
                <button v-for="s in subTabs" :key="s.key" :class="{ active: subIndicator === s.key }" @click="subIndicator = s.key">{{ s.label }}</button>
              </div>
            </template>
            <div class="row" style="gap:4px;margin-left:auto;flex-wrap:wrap;justify-content:flex-end">
              <span v-if="analysisData && chartMode !== 'intraday'" class="tertiary" style="font-size:11px">{{ bars.length }} 根 · {{ periodLabel }} · {{ adjustLabel }}</span>
              <button class="btn btn-xs btn-ghost" title="全屏 (F)" @click="fullscreen = !fullscreen">{{ fullscreen ? '退出全屏' : '全屏' }}</button>
              <button v-if="chartMode !== 'intraday'" class="btn btn-xs btn-ghost" title="导出图片" @click="exportPng">导出图</button>
              <button v-if="chartMode === 'intraday'" class="btn btn-xs btn-ghost" @click="loadTrend(true)">刷新分时</button>
            </div>
          </div>
          <div class="chart-body">
            <KlineChart v-if="chartMode !== 'intraday'" ref="klineRef" :bars="bars" :analysis="analysisData?.analysis" :levels="levels" :price-digits="pDigits" :sub-indicator="subIndicator" :show-m-a="showMA" :show-b-o-l-l="showBOLL" :show-s-r="showSR" :height="chartHeight" :loading="loading" :error="chartError" :is-minute="chartMode === '60min' || chartMode === '120min'" />
            <IntradayChart v-else :points="trendPoints" :prev-close="q?.prevClose" :levels="levels" :price-digits="pDigits" :height="chartHeight" :loading="trendLoading" :error="trendError" />
          </div>
          <div class="chart-foot">
            {{ chartMode === 'intraday' ? '分时：价格线 + 均价线(VWAP) + 成交量；以昨收为中轴对称坐标。' : '前复权口径；最后一根盘中 bar 为在途数据，收盘后定型；滚轮缩放/拖拽平移，双击重置。' }}
            <span v-if="analysisData?.stale" class="badge warn" style="margin-left:6px">陈旧缓存</span>
            <span v-if="chartMode === 'intraday' && trendDate" style="margin-left:8px">分时日期 {{ trendDate }}</span>
          </div>
        </div>

        <div class="tabs" style="margin-top:10px">
          <button v-for="t in tabs" :key="t.key" class="tab" :class="{ active: tab === t.key }" @click="switchTab(t.key)">{{ t.label }}</button>
        </div>
        <div class="tab-body panel" style="border-top:none;border-radius:0 0 var(--radius-panel) var(--radius-panel)">
          <template v-if="tab === 'tech'">
            <div v-if="!analysisData" class="muted">加载中…</div>
            <div v-else class="ind-grid">
              <div v-for="it in indicatorList" :key="it.label" class="ind-item">
                <span class="tertiary">{{ it.label }}</span>
                <b class="mono" :class="it.cls || ''">{{ it.value }}</b>
                <span class="muted" style="font-size:11px">{{ it.sub || '' }}</span>
              </div>
            </div>
            <div v-if="analysisData" class="section-title">近期形态（近 5 根）</div>
            <div class="row wrap" v-if="analysisData">
              <span v-for="(p, i) in analysisData.analysis.patterns.recent" :key="i" class="badge" :class="p.direction === 'bull' ? 'up' : p.direction === 'bear' ? 'down' : ''">{{ p.label }} · {{ p.date }}</span>
              <span v-if="!analysisData.analysis.patterns.recent.length" class="muted">未识别到显著 K 线形态</span>
            </div>
            <div v-if="analysisData" class="section-title">支撑 / 压力位（按距离）</div>
            <table v-if="analysisData" class="dt" style="font-size:12px">
              <thead><tr><th>类型</th><th>价格</th><th class="num">命中次数</th><th>最近测试</th><th class="num">距现价</th></tr></thead>
              <tbody>
                <tr v-for="(s, i) in analysisData.analysis.supportResistance.support" :key="'s' + i">
                  <td><span class="badge down">支撑</span></td><td class="mono">{{ pf(s.price) }}</td><td class="num mono">{{ s.hits }}</td><td class="mono muted">{{ s.lastDate || '—' }}</td>
                  <td class="num mono" :class="nearPct(s.price, 2) ? 'warn' : ''">{{ distPct(s.price) }}</td>
                </tr>
                <tr v-for="(s, i) in analysisData.analysis.supportResistance.resistance" :key="'r' + i">
                  <td><span class="badge warn">压力</span></td><td class="mono">{{ pf(s.price) }}</td><td class="num mono">{{ s.hits }}</td><td class="mono muted">{{ s.lastDate || '—' }}</td>
                  <td class="num mono">{{ distPct(s.price) }}</td>
                </tr>
              </tbody>
            </table>
          </template>

          <template v-else-if="tab === 'f10'">
            <div v-if="f10Loading" class="muted">加载 F10 财务数据…</div>
            <div v-else-if="f10Error" class="error-banner" style="margin:0">{{ f10Error }}</div>
            <template v-else-if="f10">
              <div class="row wrap" style="margin-bottom:8px">
                <span v-if="f10.reportPeriod" class="badge accent">报告期 {{ f10.reportPeriod }}</span>
                <span v-if="f10.verdict" class="badge">{{ f10.verdict }}</span>
                <span v-if="f10.diagnosis" class="muted">{{ f10.diagnosis }}</span>
              </div>
              <table class="dt" style="font-size:12px">
                <thead><tr><th>指标</th><th class="num">本期</th><th class="num">去年同期</th><th>点评</th></tr></thead>
                <tbody>
                  <tr v-for="(it, i) in f10.items || []" :key="i">
                    <td>{{ it.name }}</td><td class="num mono">{{ it.value }}</td><td class="num mono muted">{{ it.prev }}</td><td class="muted">{{ it.comment }}</td>
                  </tr>
                </tbody>
              </table>
              <div v-if="!(f10.items || []).length" class="empty-state">未解析到财务指标（页面结构可能变更或无 F10 数据）</div>
            </template>
          </template>

          <template v-else-if="tab === 'review'">
            <div v-if="reviewLoading" class="muted">加载复盘快照…</div>
            <table v-else class="dt" style="font-size:12px">
              <thead><tr><th>日期</th><th class="num">收盘</th><th class="num">评分</th><th>信号</th><th class="num">3日</th><th class="num">5日</th></tr></thead>
              <tbody>
                <tr v-for="s in reviewSnaps" :key="s.tradeDate">
                  <td class="mono">{{ s.tradeDate }}</td><td class="num mono">{{ pf(s.snapshot.close) }}</td><td class="num mono">{{ s.snapshot.score ?? '—' }}</td>
                  <td><span class="badge">{{ s.snapshot.signalLabel || s.snapshot.signal || '—' }}</span></td>
                  <td class="num mono" :class="tone(s.outcome?.[3]?.ret)">{{ s.outcome?.[3] ? fmtPct(s.outcome[3].ret * 100) : '—' }}</td>
                  <td class="num mono" :class="tone(s.outcome?.[5]?.ret)">{{ s.outcome?.[5] ? fmtPct(s.outcome[5].ret * 100) : '—' }}</td>
                </tr>
              </tbody>
            </table>
            <div v-if="!reviewSnaps.length && !reviewLoading" class="empty-state">暂无该股每日快照</div>
          </template>

          <template v-else-if="tab === 'observe'">
            <div v-if="observeLoading" class="muted">加载观察信号…</div>
            <div v-else-if="!observeAlerts.length" class="empty-state">暂无观察信号记录</div>
            <div v-for="a in observeAlerts" :key="a.id" class="observe-row">
              <span class="mono tertiary">{{ fmtDateTime(a.ts) }}</span>
              <span class="badge observe">{{ alertKindLabel(a.kind) }}</span>
              <span class="muted grow">{{ a.message }}</span>
            </div>
          </template>
        </div>
      </div>

      <!-- 右侧量化面板 -->
      <aside class="detail-right">
        <div class="panel" style="padding:12px">
          <div class="row justify-between"><span class="panel-title">量化评分</span><span class="tertiary" style="font-size:11px">{{ quantTime || '—' }}</span></div>
          <div v-if="analysisData" class="row" style="gap:14px;margin-top:6px;align-items:center">
            <div class="gauge-wrap">
              <svg viewBox="0 0 160 92" width="150" height="86" role="img" :aria-label="`评分 ${scoreTotal}`">
                <path d="M 16 82 A 64 64 0 0 1 144 82" fill="none" stroke="var(--bg-inset)" stroke-width="10" stroke-linecap="round" />
                <path d="M 16 82 A 64 64 0 0 1 144 82" fill="none" :stroke="scoreColor" stroke-width="10" stroke-linecap="round" :stroke-dasharray="201" :stroke-dashoffset="201 * (1 - scoreTotal / 100)" />
                <text x="80" y="66" text-anchor="middle" class="gauge-num">{{ scoreTotal }}</text>
                <text x="80" y="84" text-anchor="middle" class="gauge-sub">{{ signalLabel }}</text>
              </svg>
            </div>
            <div class="col grow" style="gap:6px">
              <div class="row wrap" style="gap:6px">
                <span class="badge" :class="gradeBadge(signalGrade)">{{ signalLabel }}</span>
                <span class="badge">{{ baseSignal }}</span>
              </div>
              <div v-for="c in conflicts" :key="c" class="row" style="gap:5px;align-items:flex-start"><AlertTriangle :size="12" class="warn" style="flex:none;margin-top:2px" /><span class="muted" style="font-size:11.5px">{{ c }}</span></div>
              <div v-if="!conflicts.length" class="row" style="gap:5px"><Check :size="12" class="up" /><span class="muted" style="font-size:11.5px">无明显矛盾信号</span></div>
            </div>
          </div>
          <div v-else class="muted" style="padding:8px 0">正在计算量化评分…</div>

          <template v-if="analysisData">
            <div class="section-title" style="margin-top:10px">六因子</div>
            <div class="factor-list">
              <div v-for="f in factors" :key="f.key" class="factor-row">
                <span class="factor-name">{{ f.label }}</span>
                <span class="factor-bar"><i :style="{ width: f.value + '%' }" :class="f.value >= 60 ? 'up' : f.value <= 40 ? 'down' : ''"></i></span>
                <span class="mono factor-val">{{ Math.round(f.value) }}</span>
                <span class="mono tertiary factor-w">{{ Math.round(f.weight * 100) }}%</span>
              </div>
            </div>
          </template>
        </div>

        <div class="panel" style="padding:12px" v-if="priceLadder.length">
          <div class="panel-title">关键价位</div>
          <div class="ladder" style="margin-top:8px">
            <div v-for="row in priceLadder" :key="row.label" class="ladder-row" :class="{ current: row.current }">
              <span class="ladder-label"><i class="ladder-dot" :style="{ background: row.color }"></i>{{ row.label }}</span>
              <span class="mono ladder-price">{{ pf(row.price) }}</span>
              <span class="mono ladder-dist" :class="row.tone">{{ row.dist }}</span>
            </div>
          </div>
          <div class="tertiary" style="font-size:11px;margin-top:8px">参照位来自日线分型枢轴；止损为建仓时固化值。</div>
        </div>

        <div class="panel" style="padding:12px" v-if="quantData">
          <div class="panel-title">多周期共振</div>
          <div v-if="multiTf" class="stack" style="gap:6px;margin-top:8px">
            <div class="row justify-between"><span class="muted">日线</span><span class="badge" :class="gradeBadge(multiTf.day?.signalGrade)">{{ multiTf.day?.signalLabel || '—' }} · {{ multiTf.day?.score ?? '—' }}</span></div>
            <div class="row justify-between"><span class="muted">周线</span><span v-if="multiTf.week" class="badge" :class="gradeBadge(multiTf.week.signalGrade)">{{ multiTf.week.signalLabel || '—' }} · {{ multiTf.week.score ?? '—' }}</span><span v-else class="tertiary">周线数据不足</span></div>
            <div class="row justify-between"><span class="muted">判定</span><span class="badge accent">{{ multiTf.resonance }}</span></div>
          </div>
          <div v-else class="muted" style="margin-top:6px">暂无多周期结果</div>
          <div class="section-title">盘中特征 <span class="tertiary" style="font-weight:400">（盘中估算）</span></div>
          <template v-if="features">
            <div class="feature-list">
              <div><span class="muted">VWAP</span><b class="mono">{{ pf(features.vwap) }}</b><span class="mono" :class="tone(features.vwapDevPct)">{{ fmtPct(features.vwapDevPct) }}</span></div>
              <div><span class="muted">1m / 3m / 5m 涨速</span><b class="mono" :class="tone(features.speed5m)">{{ fmtPct(features.speed1m) }} / {{ fmtPct(features.speed3m) }} / {{ fmtPct(features.speed5m) }}</b></div>
              <div><span class="muted">日内位置</span><b class="mono">{{ fmtNum(features.dayPosPct, 0) }}%</b><span class="tertiary mono">低 {{ pf(features.dayLow) }} / 高 {{ pf(features.dayHigh) }}</span></div>
              <div><span class="muted">相对大盘</span><b class="mono" :class="tone(features.relStrengthPct)">{{ fmtPct(features.relStrengthPct) }}</b></div>
              <div><span class="muted">估算全天成交额</span><b class="mono">{{ fmtAmount(features.estAmount) }}</b></div>
              <div><span class="muted">5分钟 MACD</span><b class="mono" :class="features.macd5m ? (features.macd5m.hist >= 0 ? 'up' : 'down') : ''">{{ features.macd5m ? `DIF ${fmtNum(features.macd5m.dif, 3)} · 柱 ${fmtNum(features.macd5m.hist, 3)}` : '数据不足' }}</b></div>
            </div>
          </template>
          <div v-else class="muted" style="margin-top:4px">交易时段将实时计算 VWAP / 涨速 / 相对强弱 / 5 分钟指标</div>
        </div>

        <div class="panel" style="padding:12px" v-if="position">
          <div class="row justify-between"><span class="panel-title">持仓</span><span class="badge accent">{{ position.qty }} 股</span></div>
          <div class="pos-grid" style="margin-top:8px">
            <div><span class="muted">成本 / 现价</span><b class="mono">{{ pf(position.avgCost) }} / {{ pf(q?.price || position.price) }}</b></div>
            <div><span class="muted">浮动盈亏</span><b class="mono" :class="tone(floatPct)">{{ fmtSignedMoney(floatPnl) }} ({{ fmtPct(floatPct) }})</b></div>
            <div><span class="muted">固化止损</span><b class="mono" :class="stopBroken ? 'down' : ''">{{ pf(position.stop) }} {{ stopBroken ? '· 破位' : '' }}</b></div>
            <div><span class="muted">距止损 / 仓位%</span><b class="mono">{{ position.stopDistPct != null ? fmtPct(position.stopDistPct, 1) : '—' }} / {{ position.positionPct != null ? fmtNum(position.positionPct, 1) + '%' : '—' }}</b></div>
            <div><span class="muted">单笔风险</span><b class="mono" :class="position.riskWarning ? 'warn' : ''">{{ position.riskAmount != null ? fmtAmount(position.riskAmount) : '—' }}</b></div>
            <div><span class="muted">违规天数</span><b class="mono" :class="position.violationStreak ? 'down' : ''">{{ position.violationStreak || 0 }}</b></div>
          </div>
          <div v-if="position.stopBroken" class="warn-banner" style="margin:8px 0 0">已跌破固化止损，按纪律先处理风险。</div>
        </div>

        <div class="panel" style="padding:12px" v-if="analysisData">
          <div class="panel-title">关键指标</div>
          <div class="kv-list">
            <div><span class="muted">ATR14 / ATR%</span><b class="mono">{{ pf(analysisData.analysis.atr?.value) }} / {{ fmtNum(analysisData.analysis.atr?.pct) }}%</b></div>
            <div><span class="muted">ADX / DMI</span><b class="mono">{{ fmtNum(analysisData.analysis.adx?.adx, 1) }} · {{ analysisData.analysis.adx?.trend }}</b></div>
            <div><span class="muted">均线排列</span><b>{{ analysisData.analysis.ma?.alignment }}</b></div>
            <div><span class="muted">MACD</span><b>{{ analysisData.analysis.macd?.status }} · 柱 {{ fmtNum(analysisData.analysis.macd?.hist, 3) }}</b></div>
            <div><span class="muted">KDJ (K/D/J)</span><b class="mono">{{ fmtNum(analysisData.analysis.kdj?.k, 1) }} / {{ fmtNum(analysisData.analysis.kdj?.d, 1) }} / {{ fmtNum(analysisData.analysis.kdj?.j, 1) }}</b></div>
            <div><span class="muted">RSI6 / 12 / 24</span><b class="mono">{{ fmtNum(analysisData.analysis.rsi?.rsi6, 1) }} / {{ fmtNum(analysisData.analysis.rsi?.rsi12, 1) }} / {{ fmtNum(analysisData.analysis.rsi?.rsi24, 1) }}</b></div>
            <div><span class="muted">BOLL 带宽</span><b class="mono">{{ fmtNum(analysisData.analysis.boll?.bandwidth, 2) }}%</b></div>
            <div><span class="muted">SAR / ROC</span><b class="mono">{{ pf(analysisData.analysis.sar?.value) }} / {{ fmtNum(analysisData.analysis.roc?.value, 2) }}</b></div>
          </div>
        </div>
      </aside>
    </div>

    <TradeModal v-model="tradeOpen" :mode="tradeMode" :code="code" :name="quoteName" :default-price="q?.price" :is-add="!position" :default-qty="tradeMode === 'sell' ? position?.qty : null" :default-stop="tradeMode === 'buy' && position ? position.stop : null" @done="onTradeDone" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { RefreshCw, AlertTriangle, Check } from 'lucide-vue-next';
import KlineChart from '@/charts/KlineChart.vue';
import IntradayChart from '@/charts/IntradayChart.vue';
import TradeModal from '@/components/TradeModal.vue';
import { api } from '@/api/rest';
import { toBeijingClock } from '@/composables/bjtime';
import { useAppStore } from '@/stores/app';
import { useQuotesStore } from '@/stores/quotes';
import {
  fmtPrice, fmtPriceFor, priceDigits, fmtSigned, fmtPct, fmtAmount, fmtNum, fmtDateTime, fmtSignedMoney, tone,
  SIGNAL_GRADE_TONE, alertKindLabel, num,
} from '@/composables/useFormat';

const route = useRoute();
const router = useRouter();
const app = useAppStore();
const quotes = useQuotesStore();

const code = computed(() => String(route.params.code || ''));
const chartMode = ref((route.query.mode as string) || 'day');
const adjust = ref((route.query.adjust as string) || 'forward');
const tab = ref('tech');
const loading = ref(false);
const error = ref('');
const analysisData = ref<any>(null);
const trendData = ref<any>({ points: [], tradeDate: '', source: null });
const trendLoading = ref(false);
const trendError = ref('');
const quantData = ref<any>(null);
const positionsData = ref<any>(null);
const watchlist = ref<any[]>([]);
const f10 = ref<any>(null);
const f10Loading = ref(false);
const f10Error = ref('');
const reviewSnaps = ref<any[]>([]);
const reviewLoading = ref(false);
const observeAlerts = ref<any[]>([]);
const observeLoading = ref(false);
const subIndicator = ref<any>('volume');
const showMA = ref(true);
const showBOLL = ref(false);
const showSR = ref(true);
const fullscreen = ref(false);
const tradeOpen = ref(false);
const tradeMode = ref<'buy' | 'sell'>('buy');
const klineRef = ref<any>(null);
const seq = { analyze: 0, trend: 0, quant: 0, quote: 0, f10: 0, review: 0, observe: 0, positions: 0, watchlist: 0 };
function bump(k: keyof typeof seq) { return ++seq[k]; }
const quoteOverride = ref<any>(null);
const priceFlash = ref<'up' | 'down' | null>(null);
let flashTimer: number | null = null;
let lastPrice: number | null = null;
const winH = ref(window.innerHeight);
let resizeHandler: (() => void) | null = null;

const periods = [
  { key: 'intraday', label: '分时' }, { key: '60min', label: '60分' }, { key: 'day', label: '日' },
  { key: 'week', label: '周' }, { key: 'month', label: '月' }, { key: '120min', label: '120分' },
];
const subTabs = [
  { key: 'volume', label: '成交量' }, { key: 'macd', label: 'MACD' }, { key: 'kdj', label: 'KDJ' }, { key: 'rsi', label: 'RSI' }, { key: 'none', label: '无副图' },
];
const tabs = [
  { key: 'tech', label: '技术指标' }, { key: 'f10', label: 'F10 财务' }, { key: 'review', label: '复盘快照' }, { key: 'observe', label: '观察信号' },
];

const liveRow = computed(() => quotes.byCode[code.value] || null);
const q = computed(() => liveRow.value || quoteOverride.value || null);
const quoteName = computed(() => liveRow.value?.name || analysisData.value?.name || quoteOverride.value?.name || code.value);
const marketLabel = computed(() => {
  const m = liveRow.value?.market || quoteOverride.value?.market || analysisData.value?.market;
  return m === '17' ? '沪' : m === '33' ? '深' : m === '48' ? '板块' : m ? `市场 ${m}` : '';
});
const isBoard = computed(() => /^88\d{4}$/.test(code.value));
const pDigits = computed(() => priceDigits(code.value, liveRow.value?.market || quoteOverride.value?.market || analysisData.value?.market));
function pf(v: any, digits?: number): string { return fmtPrice(v, digits != null ? digits : pDigits.value); }
const bars = computed(() => analysisData.value?.bars || []);
const chartError = computed(() => error.value);
const adjustLabel = computed(() => ({ forward: '前复权', none: '不复权', backward: '后复权' } as Record<string, string>)[adjust.value] || adjust.value);
const periodLabel = computed(() => ({ intraday: '分时', '60min': '60分钟', day: '日线', week: '周线', month: '月线', '120min': '120分钟' } as Record<string, string>)[chartMode.value] || chartMode.value);
const chartHeight = computed(() => fullscreen.value ? Math.max(360, winH.value - 210) : 500);
const levels = computed(() => {
  const qv = liveRow.value;
  const kind = (quantData.value?.levels?.payload) || {};
  const sr = analysisData.value?.analysis?.supportResistance;
  const stop = qv?.stop ?? kind.stop ?? null;
  return {
    support: qv?.support ?? sr?.support?.[0]?.price ?? kind.support ?? null,
    resistance: qv?.resistance ?? sr?.resistance?.[0]?.price ?? kind.resistance ?? null,
    stop,
  };
});

const priceLadder = computed(() => {
  const cur = num(q.value?.price) ?? num(analysisData.value?.analysis?.latest?.close);
  const list: any[] = [];
  const add = (label: string, v: any, color: string) => {
    const n = num(v);
    if (n == null || n <= 0) return;
    const distPctVal = cur && cur > 0 ? ((n - cur) / cur) * 100 : null;
    list.push({
      label, price: n, color, raw: n,
      dist: label === '现价' ? '—' : (distPctVal == null ? '—' : fmtPct(distPctVal, 1)),
      tone: label === '现价' ? '' : (distPctVal == null ? '' : distPctVal > 0 ? 'up' : distPctVal < 0 ? 'down' : ''),
      current: label === '现价',
    });
  };
  add('压力', levels.value.resistance, 'var(--level-resistance)');
  add('现价', cur, 'var(--accent)');
  add('支撑', levels.value.support, 'var(--level-support)');
  add('止损', levels.value.stop, 'var(--level-stop)');
  list.sort((a, b) => b.raw - a.raw);
  return list;
});

const quoteFields = computed(() => {
  const r = q.value || {};
  return [
    { label: '今开', value: pf(r.open) },
    { label: '最高', value: pf(r.high), cls: r.high != null && r.prevClose != null && r.high > r.prevClose ? 'up' : '' },
    { label: '最低', value: pf(r.low), cls: r.low != null && r.prevClose != null && r.low < r.prevClose ? 'down' : '' },
    { label: '昨收', value: pf(r.prevClose) },
    { label: '成交量', value: fmtAmount(r.volume != null ? r.volume / 100 : null) + (r.volume != null ? '手' : '') },
    { label: '成交额', value: fmtAmount(r.amount) },
    { label: '换手率', value: r.turnoverRate != null ? fmtNum(r.turnoverRate) + '%' : '—' },
    { label: '量比', value: fmtNum(r.volumeRatio) },
    { label: 'PE(动)', value: fmtNum(r.pe) },
    { label: 'PB', value: fmtNum(r.pb) },
    { label: '总市值', value: fmtAmount(r.totalMv) },
    { label: '流通市值', value: fmtAmount(r.floatMv) },
    { label: '涨停', value: pf(r.limitUp), cls: 'up' },
    { label: '跌停', value: pf(r.limitDown), cls: 'down' },
  ];
});

const inWatchlist = computed(() => watchlist.value.some(w => w.code === code.value));
const position = computed(() => (positionsData.value?.positions || []).find((p: any) => p.code === code.value) || null);
const floatPct = computed(() => {
  const p = position.value; const price = num(q.value?.price) ?? num(p?.price);
  if (!p || price == null || !p.avgCost) return null;
  return ((price - p.avgCost) / p.avgCost) * 100;
});
const floatPnl = computed(() => {
  const p = position.value; const price = num(q.value?.price) ?? num(p?.price);
  if (!p || price == null) return null;
  return (price - p.avgCost) * p.qty;
});
const stopBroken = computed(() => {
  const p = position.value; const price = num(q.value?.price) ?? num(p?.price);
  return !!(p && p.stop != null && price != null && price <= p.stop);
});

// analysis derived
const scoreTotal = computed(() => Number(analysisData.value?.analysis?.score?.total ?? 0));
const scoreColor = computed(() => scoreTotal.value >= 60 ? 'var(--market-up)' : scoreTotal.value <= 40 ? 'var(--market-down)' : 'var(--text-tertiary)');
const signalGrade = computed(() => analysisData.value?.analysis?.signal?.grade || analysisData.value?.summary?.signalGrade || '');
const signalLabel = computed(() => analysisData.value?.analysis?.signal?.label || analysisData.value?.summary?.signalLabel || '—');
const baseSignal = computed(() => analysisData.value?.analysis?.signal?.base || analysisData.value?.analysis?.score?.signal || '—');
const conflicts = computed(() => analysisData.value?.analysis?.signal?.conflicts || analysisData.value?.summary?.conflicts || []);
const scoreWeights = computed(() => analysisData.value?.analysis?.score?.weights || {});
const FACTOR_LABELS: Record<string, string> = { trend: '趋势', momentum: '动量', volume: '量能', swing: '摆动', risk: '风险', pattern: '形态' };
const factors = computed(() => {
  const fs = analysisData.value?.analysis?.score?.factors || {};
  return Object.keys(FACTOR_LABELS).map(k => ({ key: k, label: FACTOR_LABELS[k], value: Number(fs[k] ?? 50), weight: Number(scoreWeights.value[k] ?? 0) }));
});
const quantTime = computed(() => {
  const t = quantData.value?.technical?.computedAt || analysisData.value?.summary?.date;
  return t ? String(t).replace('T', ' ').slice(0, 16) : '';
});
const multiTf = computed(() => quantData.value?.technical?.payload?.multiTf || quantData.value?.multiTf?.payload || null);
const features = computed(() => liveRow.value?.features || quantData.value?.liveFeatures || null);
const trendPoints = computed(() => trendData.value?.points || []);
const trendDate = computed(() => trendData.value?.tradeDate || '');

const indicatorList = computed<any[]>(() => {
  const a = analysisData.value?.analysis;
  if (!a) return [];
  return [
    { label: 'MA5 / 10 / 20 / 60', value: `${pf(a.ma?.ma5)} / ${pf(a.ma?.ma10)} / ${pf(a.ma?.ma20)} / ${pf(a.ma?.ma60)}`, sub: a.ma?.alignment },
    { label: 'MACD DIF / DEA / 柱', value: `${fmtNum(a.macd?.dif, 3)} / ${fmtNum(a.macd?.dea, 3)} / ${fmtNum(a.macd?.hist, 3)}`, sub: a.macd?.status },
    { label: 'KDJ K / D / J', value: `${fmtNum(a.kdj?.k, 1)} / ${fmtNum(a.kdj?.d, 1)} / ${fmtNum(a.kdj?.j, 1)}`, sub: a.kdj?.status },
    { label: 'RSI6 / 12 / 24', value: `${fmtNum(a.rsi?.rsi6, 1)} / ${fmtNum(a.rsi?.rsi12, 1)} / ${fmtNum(a.rsi?.rsi24, 1)}`, sub: a.rsi?.status },
    { label: 'BOLL 上 / 中 / 下', value: `${pf(a.boll?.up)} / ${pf(a.boll?.mid)} / ${pf(a.boll?.low)}`, sub: `带宽 ${fmtNum(a.boll?.bandwidth)}%` },
    { label: 'ATR / ADX', value: `${pf(a.atr?.value)} / ${fmtNum(a.adx?.adx, 1)}`, sub: `ATR% ${fmtNum(a.atr?.pct)}% · ${a.adx?.trend}` },
    { label: 'CCI / WR', value: `${fmtNum(a.cci?.value, 1)} / ${fmtNum(a.wr?.value, 1)}` },
    { label: 'MFI / ROC', value: `${fmtNum(a.mfi?.value, 1)} / ${fmtNum(a.roc?.value, 2)}` },
    { label: 'VWAP / SAR', value: `${pf(a.vwap?.value)} / ${pf(a.sar?.value)}`, sub: a.sar?.trend },
    { label: 'OBV 趋势', value: a.obv?.trend || '—', sub: `区间 ${fmtPct(a.stats?.rangePct)} · 振幅 ${fmtNum(a.stats?.rangeAmp)}%` },
  ];
});

function distPct(ref: any) {
  const price = num(q.value?.price) ?? num(analysisData.value?.analysis?.latest?.close);
  const r = num(ref);
  if (price == null || r == null || !r) return '—';
  return fmtPct(((price - r) / r) * 100, 1);
}
function nearPct(ref: any, th: number) {
  const price = num(q.value?.price); const r = num(ref);
  if (price == null || r == null || !r) return false;
  return Math.abs(((price - r) / r) * 100) <= th;
}
function gradeBadge(g: any) {
  const t = SIGNAL_GRADE_TONE[g];
  return t === 'up' ? 'up' : t === 'down' ? 'down' : t === 'warn' ? 'warn' : '';
}

// 4 = 日/周/月/120分 快速键映射（数字键 1-6 与 periods 对齐）
const MODE_BY_DIGIT: Record<string, string> = { '1': 'intraday', '2': '60min', '3': 'day', '4': 'week', '5': 'month', '6': '120min' };

async function loadAnalyze(refresh = false) {
  if (chartMode.value === 'intraday') { await loadTrend(refresh); return; }
  const myCode = code.value, myMode = chartMode.value, myAdjust = adjust.value;
  const s = bump('analyze');
  loading.value = true; error.value = '';
  try {
    const count = myMode === 'day' ? 250 : 120;
    const r = await api.get(`/analyze/${myCode}`, { period: myMode, adjust: myAdjust, count, refresh: refresh ? 1 : undefined });
    if (s !== seq.analyze || code.value !== myCode || chartMode.value !== myMode) return;
    analysisData.value = r;
  } catch (e: any) {
    if (s === seq.analyze && code.value === myCode) error.value = e.message || '分析加载失败';
  } finally { if (s === seq.analyze) loading.value = false; }
}
async function loadBackgroundAnalysis() {
  const myCode = code.value;
  const s = bump('analyze');
  try {
    const r = await api.get(`/analyze/${myCode}`, { period: 'day', adjust: 'forward', count: 250 });
    if (s !== seq.analyze || code.value !== myCode || chartMode.value !== 'intraday') return;
    analysisData.value = r;
  } catch (e) { /* ignore: 仅在无数据时供量化面板使用 */ }
}
async function loadTrend(refresh = false) {
  const myCode = code.value;
  const s = bump('trend');
  trendLoading.value = true; trendError.value = '';
  try {
    const r = await api.get(`/trend/${myCode}`, { count: 0, refresh: refresh ? 1 : undefined });
    if (s !== seq.trend || code.value !== myCode) return;
    trendData.value = r || { points: [], tradeDate: '' };
  } catch (e: any) {
    if (s === seq.trend && code.value === myCode) trendError.value = e.message || '分时加载失败';
  } finally { if (s === seq.trend) trendLoading.value = false; }
}
async function loadQuant() {
  const myCode = code.value;
  const s = bump('quant');
  try {
    const r = await api.get(`/quant/${myCode}`, { compute: 1 });
    if (s === seq.quant && code.value === myCode) quantData.value = r;
  } catch (e) { /* ignore */ }
}
async function loadQuote() {
  const myCode = code.value;
  const s = bump('quote');
  try {
    const r = await api.get(`/quote/${myCode}`);
    if (s === seq.quote && code.value === myCode) quoteOverride.value = { ...r, name: r.name || quoteName.value };
  } catch (e) { /* ignore */ }
}
async function loadPositions() {
  const myCode = code.value;
  const s = bump('positions');
  try {
    const r = await api.get('/positions');
    if (s === seq.positions && code.value === myCode) positionsData.value = r;
  } catch (e) { /* ignore */ }
}
async function loadWatchlist() {
  const myCode = code.value;
  const s = bump('watchlist');
  try {
    const r = await api.get('/watchlist');
    if (s === seq.watchlist && code.value === myCode) watchlist.value = r;
  } catch (e) { /* ignore */ }
}
async function refreshAll(refresh = false) {
  if (chartMode.value === 'intraday') await loadTrend(refresh);
  else await loadAnalyze(refresh);
  loadQuant();
  loadPositions();
  loadWatchlist();
  if (refresh) loadQuote();
}
function setMode(m: string) {
  chartMode.value = m;
  router.replace({ query: { ...route.query, mode: m } });
  if (m === 'intraday') {
    loadTrend(false);
    if (!analysisData.value) loadBackgroundAnalysis();
  } else loadAnalyze(false);
}
async function switchTab(t: string) {
  tab.value = t;
  const myCode = code.value;
  if (t === 'f10' && !f10.value && !f10Loading.value) {
    const s = bump('f10');
    f10Loading.value = true; f10Error.value = '';
    try {
      const r = await api.get(`/fundamental/${myCode}`);
      if (s === seq.f10 && code.value === myCode) f10.value = r;
    } catch (e: any) { if (s === seq.f10 && code.value === myCode) f10Error.value = e.message || 'F10 加载失败'; }
    finally { if (s === seq.f10) f10Loading.value = false; }
  }
  if (t === 'review') {
    const s = bump('review');
    reviewLoading.value = true;
    try {
      const r = await api.get('/daily/snapshots', { code: myCode, limit: 60 });
      if (s === seq.review && code.value === myCode) reviewSnaps.value = r;
    } catch (e) { if (s === seq.review && code.value === myCode) reviewSnaps.value = []; }
    finally { if (s === seq.review) reviewLoading.value = false; }
  }
  if (t === 'observe') {
    const s = bump('observe');
    observeLoading.value = true;
    try {
      const r = await api.get('/alerts', { code: myCode, category: 'observe', limit: 100 });
      if (s === seq.observe && code.value === myCode) observeAlerts.value = r.items || [];
    } catch (e) { if (s === seq.observe && code.value === myCode) observeAlerts.value = []; }
    finally { if (s === seq.observe) observeLoading.value = false; }
  }
}
async function toggleWatch() {
  try {
    if (inWatchlist.value) {
      await api.del(`/watchlist/${code.value}`);
      app.toast({ level: 'success', title: `已移除自选 ${code.value}` });
    } else {
      await api.post('/watchlist', { code: code.value, name: quoteName.value });
      app.toast({ level: 'success', title: `已加入自选 ${code.value}` });
    }
    await loadWatchlist();
    quotes.reload();
  } catch (e: any) { app.toast({ level: 'warn', title: '操作失败', message: e.message }); }
}
function openTrade(mode: 'buy' | 'sell') {
  if (mode === 'sell' && !position.value) return;
  tradeMode.value = mode; tradeOpen.value = true;
}
async function onTradeDone() {
  await loadPositions();
  await quotes.reload();
}
function exportPng() {
  if (klineRef.value?.downloadPng) klineRef.value.downloadPng(`${code.value}-${chartMode.value}-${adjust.value}`);
}
function goBack() {
  if (window.history.length > 1) router.back(); else router.push('/monitor');
}

function onKey(e: KeyboardEvent) {
  if (e.defaultPrevented) return;
  const el = e.target as HTMLElement;
  if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
  if (el && (el.tagName === 'BUTTON' || el.tagName === 'A' || el.getAttribute?.('role') === 'button')) return;
  if (app.commandOpen || !app.authenticated) return;
  if (document.querySelector('.overlay-backdrop, .cmdk-backdrop')) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'f' || e.key === 'F') { e.preventDefault(); fullscreen.value = !fullscreen.value; return; }
  if (e.key === 'Escape' && fullscreen.value) { fullscreen.value = false; return; }
  if (MODE_BY_DIGIT[e.key]) { e.preventDefault(); setMode(MODE_BY_DIGIT[e.key]); return; }
  if (e.key.toLowerCase() === 'r') { e.preventDefault(); refreshAll(true); }
}
function onDocClick(e: MouseEvent) {
  // 点击空白关闭列设置不需要；这里处理全屏 ESC 无需
}

watch(() => route.params.code, async (n, o) => {
  if (!n || n === o) return;
  resetState();
  await init();
});
watch(() => route.query.mode, m => {
  if (m && m !== chartMode.value && periods.some(p => p.key === m)) {
    chartMode.value = String(m);
    refreshAll(false);
  }
});
watch(liveRow, (row, prev) => {
  if (!row) return;
  const price = num(row.price);
  if (price != null && lastPrice != null && price !== lastPrice) {
    priceFlash.value = price > lastPrice ? 'up' : 'down';
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = window.setTimeout(() => { priceFlash.value = null; }, 400);
  }
  if (price != null) lastPrice = price;
  // 分时实时追加/更新最后一分钟
  if (chartMode.value === 'intraday' && price != null) {
    const pts = trendData.value.points || [];
    if (pts.length) {
      const clk = toBeijingClock();
      const t = `${String(clk.hour).padStart(2, '0')}:${String(clk.min).padStart(2, '0')}`;
      const inSessionTime = (t >= '09:30' && t <= '11:30') || (t >= '13:00' && t <= '15:30');
      const last = pts[pts.length - 1];
      if (last.time === t) { last.price = price; }
      else if (inSessionTime) { pts.push({ time: t, price, volume: null, amount: null, avgPrice: row.features?.vwap ?? null }); }
      trendData.value = { ...trendData.value, points: pts.slice() };
    }
  }
});

function resetState() {
  for (const k of Object.keys(seq)) seq[k as keyof typeof seq]++;
  analysisData.value = null; quantData.value = null; quoteOverride.value = null;
  trendData.value = { points: [], tradeDate: '' };
  f10.value = null; f10Error.value = ''; reviewSnaps.value = []; observeAlerts.value = [];
  loading.value = false; trendLoading.value = false;
  error.value = ''; lastPrice = null; tab.value = 'tech';
}
async function init() {
  fullscreen.value = false;
  await Promise.all([refreshAll(false), loadQuote()]);
  if (chartMode.value === 'intraday' && !analysisData.value) await loadBackgroundAnalysis();
}
onMounted(() => {
  init();
  window.addEventListener('keydown', onKey);
  resizeHandler = () => { winH.value = window.innerHeight; };
  window.addEventListener('resize', resizeHandler);
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey);
  if (resizeHandler) window.removeEventListener('resize', resizeHandler);
  if (flashTimer) clearTimeout(flashTimer);
});
</script>

<style scoped>
.quote-head { display: flex; align-items: center; gap: 22px; padding: 14px 16px; flex-wrap: wrap; }
.quote-main { min-width: 196px; display: flex; flex-direction: column; gap: 2px; }
.price-big { font-size: 32px; font-weight: 600; line-height: 1.1; border-radius: 4px; padding: 0 2px; letter-spacing: -0.025em; }
.chg-pill { display: inline-flex; align-items: center; gap: 8px; padding: 3px 8px; border-radius: 5px; font-size: 12px; font-weight: 500; }
.chg-pill.up { color: var(--market-up); background: var(--market-up-bg); }
.chg-pill.down { color: var(--market-down); background: var(--market-down-bg); }
.chg-pill.flat { color: var(--market-flat); background: var(--bg-inset); }
.quote-grid { flex: 1; min-width: 480px; display: grid; grid-template-columns: repeat(7, minmax(72px, 1fr)); gap: 9px 16px; font-size: 11.5px; border-left: 1px solid var(--border-subtle); padding-left: 20px; }
.quote-grid > div { display: flex; flex-direction: column; gap: 1px; }
.quote-grid span { color: var(--text-tertiary); font-size: 11px; letter-spacing: 0.02em; }
.quote-grid b { font-weight: 500; font-size: 13px; color: var(--text-primary); }
.ladder { display: flex; flex-direction: column; gap: 3px; }
.ladder-row { display: grid; grid-template-columns: 1fr auto 58px; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 5px; font-size: 12px; }
.ladder-row.current { background: var(--accent-muted); }
.ladder-label { display: inline-flex; align-items: center; gap: 7px; color: var(--text-secondary); }
.ladder-dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; }
.ladder-price { font-weight: 550; font-size: 12.5px; }
.ladder-dist { text-align: right; font-size: 11.5px; color: var(--text-tertiary); }
.detail-layout { display: grid; grid-template-columns: minmax(0, 1fr) 348px; gap: 10px; align-items: start; }
.detail-left { min-width: 0; }
.detail-right { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.chart-card.fullscreen { position: fixed; inset: 0; z-index: 85; border-radius: 0; background: var(--bg-surface); display: flex; flex-direction: column; }
.chart-card.fullscreen .chart-body { flex: 1; overflow: hidden; }
.gauge-wrap { flex: none; }
.gauge-num { fill: var(--text-primary); font-family: var(--font-mono); font-size: 28px; font-weight: 600; }
.gauge-sub { fill: var(--text-secondary); font-size: 11px; }
.factor-list { display: flex; flex-direction: column; gap: 7px; }
.factor-row { display: grid; grid-template-columns: 34px 1fr 30px 34px; align-items: center; gap: 7px; font-size: 11.5px; }
.factor-name { color: var(--text-secondary); }
.factor-bar { height: 6px; background: var(--bg-inset); border-radius: 3px; overflow: hidden; box-shadow: inset 0 1px 2px rgba(0,0,0,0.2); }
.factor-bar i { display: block; height: 100%; background: var(--text-tertiary); }
.factor-bar i.up { background: var(--market-up); }
.factor-bar i.down { background: var(--market-down); }
.factor-val { text-align: right; font-size: 11.5px; }
.factor-w { text-align: right; font-size: 10.5px; }
.feature-list { display: flex; flex-direction: column; gap: 5px; font-size: 11.5px; }
.feature-list > div { display: flex; align-items: center; gap: 8px; }
.feature-list span.muted { width: 110px; flex: none; }
.feature-list b { font-weight: 500; }
.kv-list { display: flex; flex-direction: column; gap: 5px; margin-top: 6px; font-size: 11.5px; }
.kv-list > div { display: flex; justify-content: space-between; gap: 10px; }
.kv-list b { font-weight: 500; text-align: right; }
.pos-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 10px; font-size: 11.5px; }
.pos-grid > div { display: flex; flex-direction: column; gap: 1px; }
.pos-grid b { font-weight: 500; font-size: 12px; }
.ind-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 8px; padding: 10px; }
.ind-item { background: var(--bg-inset); border: 1px solid var(--border-subtle); border-radius: var(--radius-panel); padding: 9px 10px; display: flex; flex-direction: column; gap: 2px; font-size: 11.5px; transition: border-color var(--dur-fast) var(--ease); }
.ind-item:hover { border-color: var(--border-default); }
.ind-item b { font-size: 12.5px; font-weight: 500; }
.tab-body { padding: 12px; min-height: 150px; }
.observe-row { display: flex; align-items: center; gap: 8px; padding: 6px 4px; border-bottom: 1px solid var(--border-subtle); font-size: 12px; }
.chart-foot { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
:deep(.chart-head) { gap: 6px; }
.flash-up { animation: flashUp 360ms var(--ease); }
.flash-down { animation: flashDown 360ms var(--ease); }
@media (max-width: 1100px) {
  .detail-layout { grid-template-columns: 1fr; }
  .detail-right { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; }
  .quote-grid { grid-template-columns: repeat(4, minmax(70px, 1fr)); min-width: 0; border-left: none; padding-left: 0; }
}
@media (max-width: 767px) {
  .detail-right { grid-template-columns: 1fr; }
  .quote-grid { grid-template-columns: repeat(2, minmax(70px, 1fr)); }
}
</style>
