<template>
  <div class="page monitor-page">
    <div class="page-head">
      <h1 class="page-title">实时监控</h1>
      <span v-if="quotes.date" class="badge">{{ quotes.date }}</span>
      <span v-if="quotes.source" class="badge" :class="quotes.source === 'direct' ? 'warn' : 'success'">来源 {{ quotes.source === 'direct' ? '直连' : 'Bridge' }}</span>
      <span class="page-desc">自选 ∪ 持仓 · <span class="mono">{{ quotes.rows.length }}</span> 只 · 轮询 <span class="mono">{{ (app.settings?.realtime?.pollIntervalMs || 5000) / 1000 }}s</span></span>
      <div class="spacer"></div>
      <button class="btn btn-sm" :class="{ 'btn-primary': !lockSort }" :title="lockSort ? '当前锁定排序，点击开启实时重排' : '当前按排序键实时重排，点击锁定行顺序'" @click="toggleLockSort">
        {{ lockSort ? '锁定排序' : '实时重排' }}
      </button>
      <button class="btn btn-sm" :class="{ 'btn-primary': showObserve }" @click="showObserve = !showObserve">观察流 <span class="mono">{{ quotes.observeFeed.length }}</span></button>
      <button class="btn btn-sm btn-primary" @click="openAddModal">＋ 添加股票</button>
      <div style="position:relative">
        <button class="btn btn-sm" @click="showCols = !showCols">列设置</button>
        <div v-if="showCols" class="panel cols-pop">
          <div class="panel-head"><span class="panel-title">显示列</span><button class="icon-btn" style="width:20px;height:20px" @click="showCols = false"><X :size="13" /></button></div>
          <div class="panel-body stack" style="gap:6px;max-height:280px;overflow:auto">
            <label v-for="c in ALL_COLUMNS" :key="c.key" class="checkbox" :class="{ muted: c.always }">
              <input type="checkbox" :checked="visibleCols.includes(c.key)" :disabled="c.always" @change="toggleCol(c.key)" />
              {{ c.label }}
            </label>
            <button class="btn btn-xs" style="margin-top:4px" @click="resetCols">恢复默认</button>
          </div>
        </div>
      </div>
      <button class="icon-btn page-icon-btn" title="立即刷新 (R)" @click="quotes.refreshNow()"><RefreshCw :size="14" /></button>
      <button class="icon-btn page-icon-btn" :class="{ active: quotes.paused }" title="暂停/恢复轮询 (Space)" @click="togglePause">
        <component :is="quotes.paused ? Play : Pause" :size="14" />
      </button>
    </div>

    <div v-if="quotes.paused" class="warn-banner"><Pause :size="14" /> 轮询已暂停，数据停留在 {{ fmtTime(quotes.lastTickAt) }}。按 Space 或点击「恢复」继续。</div>
    <div v-if="app.wsState !== 'connected'" class="warn-banner">
      <WifiOff :size="14" /> 实时连接已断开（{{ app.wsState === 'connecting' ? '正在连接' : '正在重连' }}）· 页面数据可能延迟，最近行情时间 {{ fmtTime(quotes.lastTickAt) }}。
    </div>
    <div v-if="quotes.error" class="error-banner"><AlertTriangle :size="14" /> {{ quotes.error }} <button class="btn btn-xs" @click="quotes.loadSnapshot()">重试</button></div>
    <div v-if="phaseHint" class="info-banner"><Clock :size="14" /> {{ phaseHint }}</div>

    <div class="pool-stats" v-if="quotes.rows.length">
      <div class="stat-card">
        <div class="stat-label">池内涨跌</div>
        <div class="stat-main"><span class="up">{{ poolStats.up }}</span><span class="sep">/</span><span class="down">{{ poolStats.down }}</span><span class="stat-flat">平 {{ poolStats.flat }}</span></div>
        <div class="stat-sub"><span :class="tone(poolStats.avgPct)">平均 {{ fmtPct(poolStats.avgPct) }}</span> · 评分均值 <span class="mono">{{ poolStats.avgScore != null ? Math.round(poolStats.avgScore) : '—' }}</span></div>
      </div>
      <div class="stat-card">
        <div class="stat-label">信号分布</div>
        <div class="stat-main"><span class="up">{{ poolStats.bull }}</span><span class="stat-unit">多头</span><span class="down">{{ poolStats.bear }}</span><span class="stat-unit">空头</span></div>
        <div class="stat-sub">评分 ≥60 / ≤40 · 量化覆盖 <span class="mono">{{ poolStats.scored }}/{{ poolStats.total }}</span></div>
      </div>
      <div class="stat-card">
        <div class="stat-label">风控与观察</div>
        <div class="stat-main"><span :class="poolStats.unacked ? 'down' : ''">{{ poolStats.unacked }}</span><span class="stat-unit">未确认告警</span><span :class="poolStats.broken ? 'down' : ''">{{ poolStats.broken }}</span><span class="stat-unit">破位</span></div>
        <div class="stat-sub">观察流 <span class="mono">{{ poolStats.observeCount }}</span> 条 · 今日告警 <span class="mono">{{ poolStats.alertsToday }}</span></div>
      </div>
    </div>

    <div class="panel">
      <div class="monitor-toolbar">
        <div class="chips">
          <button v-for="g in groupChips" :key="g.key" class="chip" :class="{ active: group === g.key }" @click="group = g.key">
            {{ g.label }} <span class="count">{{ g.count }}</span>
          </button>
        </div>
        <div class="spacer"></div>
        <div class="row" style="gap:6px">
          <input ref="filterEl" v-model="search" class="input" style="width:170px" placeholder="筛选代码 / 名称  ( / )" aria-label="筛选股票" />
          <button v-for="f in statusFilters" :key="f.key" class="chip" :class="{ active: statusFilter === f.key }" @click="statusFilter = f.key">{{ f.label }}</button>
        </div>
      </div>

      <div class="dt-wrap" style="min-height:220px;max-height:calc(100vh - 318px);">
        <table class="dt monitor-table">
          <thead>
            <tr>
              <th v-for="c in cols" :key="c.key" :class="[c.align === 'r' ? 'num' : '', c.sortable !== false ? 'sortable' : '', { 'sticky-col': c.key === 'code' }]" :style="colStyle(c)" @click="c.sortable !== false && setSort(c.key)">
                {{ c.label }}<span v-if="sortKey === c.key" class="sort-ind">{{ sortDir > 0 ? '▲' : '▼' }}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            <template v-if="loadingInitial">
              <tr v-for="i in 6" :key="'sk' + i">
                <td v-for="c in cols" :key="c.key"><div class="skeleton" style="height:14px;width:70%"></div></td>
              </tr>
            </template>
            <tr v-else-if="!quotes.rows.length" >
              <td :colspan="cols.length">
                <div class="empty-state">
                  <div class="title">还没有自选股</div>
                  <div>搜索代码 / 名称 / 拼音添加要盯的股票，持仓会自动纳入监控。</div>
                  <button class="btn btn-primary" @click="openAddModal">添加自选股票</button>
                </div>
              </td>
            </tr>
            <tr v-else-if="!visibleRows.length">
              <td :colspan="cols.length"><div class="empty-state"><div class="title">没有符合条件的股票</div><button class="btn btn-sm" @click="clearFilters">清除筛选</button></div></td>
            </tr>
            <tr v-for="(r, i) in visibleRows" :key="r.code" class="clickable" :class="[r.code === selectedCode ? 'selected' : '', r.status === 'critical' ? 'risk-critical' : r.status === 'warn' ? 'risk-warn' : '']" @click="selectRow(r)" @dblclick="openDetail(r.code)">
              <template v-for="c in cols" :key="c.key">
                <td v-if="c.key === 'code'" class="sticky-col">
                  <div class="sym-cell">
                    <span class="mono code-txt">{{ r.code }}</span>
                    <span class="name-txt ellipsis" :title="r.name || r.code">{{ r.name || '—' }}</span>
                    <span v-if="r.held" class="mini-tag accent">持仓</span>
                    <span v-if="r.isBoard" class="mini-tag">指数</span>
                    <span v-if="r.stale" class="mini-tag warn">陈旧</span>
                    <span v-if="r.groupName && r.groupName !== '默认' && r.groupName !== '持仓'" class="grp-txt ellipsis">{{ r.groupName }}</span>
                  </div>
                </td>
                <td v-else-if="c.key === 'price'" class="num price-cell" :class="[tone(r.pct), r.flash ? 'flash-' + r.flash : '']">{{ fmtPriceFor(r.price, r.code, r.market) }}</td>
                <td v-else-if="c.key === 'pct'" class="num"><span class="pct-pill" :class="[tone(r.pct), heatClass(r.pct)]">{{ fmtPct(r.pct) }}</span></td>
                <td v-else-if="c.key === 'change'" class="num" :class="tone(r.change)">{{ fmtSigned(r.change, priceDigits(r.code, r.market)) }}</td>
                <td v-else-if="c.key === 'volumeRatio'" class="num">
                  <div v-if="r.volumeRatio != null" class="vr-cell">
                    <span class="mono">{{ fmtNum(r.volumeRatio) }}</span>
                    <span class="mini-track"><i :class="{ hot: Number(r.volumeRatio) >= 3 }" :style="{ width: vrWidth(r.volumeRatio) + '%' }"></i></span>
                  </div>
                  <span v-else class="tertiary">—</span>
                </td>
                <td v-else-if="c.key === 'turnoverRate'" class="num">{{ r.turnoverRate != null ? fmtNum(r.turnoverRate) + '%' : '—' }}</td>
                <td v-else-if="c.key === 'amount'" class="num">{{ fmtAmount(r.amount) }}</td>
                <td v-else-if="c.key === 'distSupPct'" class="num" :class="near(r.distSupPct, 2) ? 'warn' : ''">{{ fmtPct(r.distSupPct, 1) }}</td>
                <td v-else-if="c.key === 'distResPct'" class="num">{{ fmtPct(r.distResPct, 1) }}</td>
                <td v-else-if="c.key === 'stop'" class="num" :class="r.stopBroken ? 'down' : ''">{{ r.stop != null ? fmtPriceFor(r.stop, r.code, r.market) : '—' }}</td>
                <td v-else-if="c.key === 'distStopPct'" class="num" :class="r.stopBroken ? 'down' : near(r.distStopPct, 2) ? 'warn' : ''">{{ r.stop == null ? '—' : r.stopBroken ? '破位' : fmtPct(r.distStopPct, 1) }}</td>
                <td v-else-if="c.key === 'score'" class="num">
                  <div v-if="r.score != null" class="score-cell">
                    <span class="mono">{{ r.score }}</span>
                    <span class="score-bar"><i :style="{ width: Math.max(0, Math.min(100, r.score)) + '%' }" :class="r.score >= 60 ? 'up' : r.score <= 40 ? 'down' : ''"></i></span>
                  </div>
                  <span v-else class="tertiary">—</span>
                </td>
                <td v-else-if="c.key === 'signalLabel'"><span v-if="r.signalLabel" class="badge" :class="gradeBadge(r.signalGrade)">{{ r.signalLabel }}</span><span v-else class="tertiary">—</span></td>
                <td v-else-if="c.key === 'spark'">
                  <Sparkline v-if="r.spark && r.spark.length" :values="r.spark" :prev-close="r.prevClose" :width="64" :height="24" />
                  <span v-else class="tertiary">—</span>
                </td>
                <td v-else-if="c.key === 'status'">
                  <div class="row" style="gap:4px">
                    <span v-if="r.statusLabel" class="badge" :class="statusTone(r.status)"><span class="b-dot"></span>{{ r.statusLabel }}</span>
                    <span v-if="r.observeKinds?.length" class="badge observe" :title="r.observeKinds.map(o => o.message).join('\n')">观察</span>
                    <span v-if="!r.statusLabel && !r.observeKinds?.length" class="tertiary">—</span>
                  </div>
                </td>
                <td v-else class="num">{{ r[c.key] ?? '—' }}</td>
              </template>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="monitor-foot">
        <span>共 <span class="mono">{{ visibleRows.length }}</span> / {{ quotes.rows.length }} 只</span>
        <span class="tertiary">tick #{{ quotes.tickNo }} · 最近更新 {{ fmtTime(quotes.lastTickAt) }}</span>
        <div class="spacer"></div>
        <span class="tertiary">↑↓ 选择 · Enter 详情 · 双击打开 · / 筛选</span>
      </div>
    </div>

    <div v-if="showObserve" class="panel" style="margin-top:10px">
      <div class="panel-head">
        <span class="panel-title">观察流</span>
        <span class="badge observe" style="margin-left:4px">{{ quotes.observeFeed.length }}</span>
        <span class="page-desc">盘中量化观察提示（非买卖指令）</span>
        <div class="spacer"></div>
        <button class="btn btn-xs btn-ghost" @click="showObserve = false">收起</button>
      </div>
      <div class="panel-body" style="max-height:180px;overflow:auto;padding:6px 10px">
        <div v-if="!quotes.observeFeed.length" class="muted" style="padding:10px 0">暂无观察提示。交易时段将根据 VWAP / 涨速 / 5 分钟指标等生成。</div>
        <div v-for="o in quotes.observeFeed.slice(0, 50)" :key="o.id || (o.ts + o.code + o.kind)" class="observe-row" @click="openDetail(o.code)">
          <span class="mono tertiary">{{ fmtTime(o.ts) }}</span>
          <span class="mono">{{ o.code }}</span>
          <span>{{ o.name || '' }}</span>
          <span class="badge observe">{{ alertKindLabel(o.kind) }}</span>
          <span class="muted grow ellipsis">{{ o.message }}</span>
        </div>
      </div>
    </div>

    <Drawer v-model="drawerOpen" :title="`${selectedRow?.name || ''} ${selectedRow?.code || ''}`" :width="500">
      <template v-if="selectedRow">
        <div class="row" style="align-items:flex-start;gap:14px">
          <div class="col" style="gap:0">
            <span class="mono" style="font-size:28px;font-weight:600;letter-spacing:-.02em" :class="tone(selectedRow.pct)">{{ fmtPriceFor(selectedRow.price, selectedRow.code, selectedRow.market) }}</span>
            <span class="mono" :class="tone(selectedRow.pct)">{{ fmtSigned(selectedRow.change, priceDigits(selectedRow.code, selectedRow.market)) }} · {{ fmtPct(selectedRow.pct) }}</span>
          </div>
          <div class="grow quote-mini-grid">
            <div><span class="tertiary">今开</span><b class="mono">{{ fmtPriceFor(selectedRow.open, selectedRow.code, selectedRow.market) }}</b></div>
            <div><span class="tertiary">最高</span><b class="mono">{{ fmtPriceFor(selectedRow.high, selectedRow.code, selectedRow.market) }}</b></div>
            <div><span class="tertiary">最低</span><b class="mono">{{ fmtPriceFor(selectedRow.low, selectedRow.code, selectedRow.market) }}</b></div>
            <div><span class="tertiary">昨收</span><b class="mono">{{ fmtPriceFor(selectedRow.prevClose, selectedRow.code, selectedRow.market) }}</b></div>
            <div><span class="tertiary">量比</span><b class="mono">{{ fmtNum(selectedRow.volumeRatio) }}</b></div>
            <div><span class="tertiary">换手</span><b class="mono">{{ selectedRow.turnoverRate != null ? fmtNum(selectedRow.turnoverRate) + '%' : '—' }}</b></div>
            <div><span class="tertiary">成交额</span><b class="mono">{{ fmtAmount(selectedRow.amount) }}</b></div>
            <div><span class="tertiary">PE / PB</span><b class="mono">{{ fmtNum(selectedRow.pe) }} / {{ fmtNum(selectedRow.pb) }}</b></div>
          </div>
        </div>

        <div class="section-title">分时走势</div>
        <div class="panel" style="padding:4px">
          <IntradayChart :points="trendData" :prev-close="selectedRow.prevClose" :levels="{ support: selectedRow.support, resistance: selectedRow.resistance, stop: selectedRow.stop }" :price-digits="priceDigits(selectedRow.code, selectedRow.market)" :height="190" :loading="trendLoading" :error="trendError" />
        </div>

        <div class="section-title">参照位与风控</div>
        <div class="ref-grid">
          <div class="ref-card"><span class="tertiary">支撑</span><b class="mono">{{ fmtPriceFor(selectedRow.support, selectedRow.code, selectedRow.market) }}</b><span class="muted mono">{{ fmtPct(selectedRow.distSupPct, 1) }}</span></div>
          <div class="ref-card"><span class="tertiary">压力</span><b class="mono">{{ fmtPriceFor(selectedRow.resistance, selectedRow.code, selectedRow.market) }}</b><span class="muted mono">{{ fmtPct(selectedRow.distResPct, 1) }}</span></div>
          <div class="ref-card" :class="{ danger: selectedRow.stopBroken }"><span class="tertiary">固化止损</span><b class="mono">{{ fmtPriceFor(selectedRow.stop, selectedRow.code, selectedRow.market) }}</b><span class="mono" :class="selectedRow.stopBroken ? 'down' : ''">{{ selectedRow.stop == null ? '未设' : selectedRow.stopBroken ? '破位' : fmtPct(selectedRow.distStopPct, 1) }}</span></div>
        </div>

        <div class="section-title">量化摘要</div>
        <div class="panel" style="padding:10px">
          <div class="row" style="gap:10px;flex-wrap:wrap">
            <span v-if="selectedRow.score != null" class="badge" :class="gradeBadge(selectedRow.signalGrade)">{{ selectedRow.signalLabel || selectedRow.signal }} · {{ selectedRow.score }} 分</span>
            <span v-else class="muted">量化结果尚未计算</span>
            <span v-if="selectedRow.signal" class="muted">基础信号：{{ selectedRow.signal }}</span>
          </div>
          <div v-if="selectedRow.conflicts && selectedRow.conflicts.length" class="col" style="margin-top:8px;gap:4px">
            <div v-for="(c, i) in selectedRow.conflicts" :key="i" class="row" style="gap:6px"><AlertTriangle :size="12" class="warn"/><span class="muted">矛盾：{{ c }}</span></div>
          </div>
          <div v-if="selectedRow.features" class="feature-grid">
            <div><span class="tertiary">VWAP</span><b class="mono">{{ fmtPriceFor(selectedRow.features.vwap, selectedRow.code, selectedRow.market) }}</b><span class="mono" :class="tone(selectedRow.features.vwapDevPct)">{{ fmtPct(selectedRow.features.vwapDevPct) }}</span></div>
            <div><span class="tertiary">5m 涨速</span><b class="mono" :class="tone(selectedRow.features.speed5m)">{{ fmtPct(selectedRow.features.speed5m) }}</b></div>
            <div><span class="tertiary">日内位置</span><b class="mono">{{ fmtNum(selectedRow.features.dayPosPct, 0) }}%</b></div>
            <div><span class="tertiary">相对大盘</span><b class="mono" :class="tone(selectedRow.features.relStrengthPct)">{{ fmtPct(selectedRow.features.relStrengthPct) }}</b></div>
          </div>
          <div v-if="selectedRow.observeKinds?.length" class="col" style="margin-top:8px;gap:4px">
            <div v-for="(o, i) in selectedRow.observeKinds" :key="i" class="badge observe" style="align-self:flex-start">{{ o.message }}</div>
          </div>
        </div>

        <div class="section-title">告警与状态</div>
        <div class="row wrap">
          <span v-if="selectedRow.statusLabel" class="badge" :class="statusTone(selectedRow.status)">{{ selectedRow.statusLabel }}</span>
          <span v-if="selectedRow.isBoard" class="badge">板块指数（仅供观察，不参与告警）</span>
          <span v-if="selectedRow.held" class="badge accent">持仓中</span>
          <span v-if="selectedRow.noQuote" class="badge warn">无行情</span>
        </div>
      </template>
      <template #footer>
        <button v-if="selectedRow" class="btn" @click="openDetail(selectedRow.code)">打开详情</button>
        <button v-if="selectedRow && canAddWatch" class="btn" @click="addSelectedToWatch">加入自选</button>
        <button v-if="selectedRow && canRemoveWatch" class="btn btn-danger" @click="removeSelectedFromWatch">移除自选</button>
        <button v-if="selectedRow && selectedRow.held" class="btn" @click="openBuySelected">加仓</button>
        <button v-if="selectedRow" class="btn btn-primary" @click="openTrade(selectedRow)">{{ selectedRow.held ? '减仓/卖出' : '建仓' }}</button>
      </template>
    </Drawer>

    <Modal v-model="addModalOpen" title="添加自选股票" :width="480">
      <div class="stack">
        <div class="row" style="gap:6px">
          <input ref="addInputEl" v-model="addKeyword" class="input grow" placeholder="输入 6 位代码 / 名称 / 拼音" @keydown.enter.prevent="doAddSearch" />
          <button class="btn btn-primary" :disabled="adding" @click="doAddSearch">{{ adding ? '搜索中…' : '搜索' }}</button>
        </div>
        <div v-if="addError" class="field-error">{{ addError }}</div>
        <div v-if="addCandidates.length" class="stack" style="gap:2px;max-height:260px;overflow:auto">
          <div v-for="c in addCandidates" :key="c.code" class="add-candidate row" @click="addOne(c)">
            <span class="mono">{{ c.code }}</span>
            <span>{{ c.name }}</span>
            <span class="tertiary">{{ c.spell }}</span>
            <div class="spacer"></div>
            <span class="badge accent">＋ 加入</span>
          </div>
        </div>
        <div v-else class="muted" style="font-size:12px">支持代码直接添加；名称/拼音需 Bridge（油猴）在线，搜索失败时可直接输入 6 位代码。</div>
        <div class="row" style="gap:6px">
          <label class="field-label" style="width:64px">分组</label>
          <input v-model="addGroup" class="input" placeholder="默认" style="width:140px" />
        </div>
      </div>
    </Modal>

    <TradeModal v-model="tradeOpen" :mode="tradeMode" :code="tradeTarget?.code || ''" :name="tradeTarget?.name || ''" :default-price="tradeTarget?.price" :is-add="!tradeTarget?.held" :default-qty="tradeTarget?.held ? undefined : null" @done="onTradeDone" />
    <TradeModal v-model="sellOpen" mode="sell" :code="tradeTarget?.code || ''" :name="tradeTarget?.name || ''" :default-price="tradeTarget?.price" :default-qty="holdQty" @done="onTradeDone" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { RefreshCw, Pause, Play, WifiOff, AlertTriangle, Clock, X } from 'lucide-vue-next';
import Sparkline from '@/components/Sparkline.vue';
import IntradayChart from '@/charts/IntradayChart.vue';
import Drawer from '@/components/Drawer.vue';
import Modal from '@/components/Modal.vue';
import TradeModal from '@/components/TradeModal.vue';
import { useAppStore } from '@/stores/app';
import { useQuotesStore, type QuoteRow } from '@/stores/quotes';
import { api } from '@/api/rest';
import {
  fmtPrice, fmtPriceFor, priceDigits, fmtPct, fmtSigned, fmtAmount, fmtNum, fmtTime, tone, statusTone,
  SIGNAL_GRADE_TONE, alertKindLabel,
} from '@/composables/useFormat';

const app = useAppStore();
const quotes = useQuotesStore();
const router = useRouter();
const route = useRoute();

const ALL_COLUMNS = [
  { key: 'code', label: '股票', always: true, sortable: true },
  { key: 'price', label: '现价', align: 'r', sortable: true, width: 64 },
  { key: 'pct', label: '涨跌%', align: 'r', sortable: true, width: 72 },
  { key: 'change', label: '涨跌额', align: 'r', sortable: true },
  { key: 'volumeRatio', label: '量比', align: 'r', sortable: true, width: 78 },
  { key: 'turnoverRate', label: '换手%', align: 'r', sortable: true, width: 54 },
  { key: 'amount', label: '成交额', align: 'r', sortable: true },
  { key: 'distSupPct', label: '距支撑', align: 'r', sortable: true, width: 54 },
  { key: 'distResPct', label: '距压力', align: 'r', sortable: true },
  { key: 'stop', label: '止损', align: 'r', sortable: true, width: 58 },
  { key: 'distStopPct', label: '距止损', align: 'r', sortable: true },
  { key: 'score', label: '评分', align: 'r', sortable: true, width: 72 },
  { key: 'signalLabel', label: '信号', sortable: true, width: 62 },
  { key: 'spark', label: '分时', sortable: false, width: 68 },
  { key: 'status', label: '状态', sortable: true, width: 70 },
];
const DEFAULT_COLS = ['code', 'price', 'pct', 'volumeRatio', 'turnoverRate', 'distSupPct', 'stop', 'score', 'signalLabel', 'spark', 'status'];

const search = ref('');
const filterEl = ref<HTMLInputElement | null>(null);
const group = ref('all');
const statusFilter = ref('all');
const sortKey = ref(localStorage.getItem('wb.sortKey') || 'code');
const sortDir = ref(Number(localStorage.getItem('wb.sortDir') || 1));
const lockSort = ref(localStorage.getItem('wb.lockSort') === '1');
const showCols = ref(false);
const showObserve = ref(false);
const visibleCols = ref<string[]>(loadCols());
const selectedCode = ref('');
const drawerOpen = ref(false);
const trendData = ref<any[]>([]);
const trendLoading = ref(false);
const trendError = ref('');
const addModalOpen = ref(false);
const addKeyword = ref('');
const addCandidates = ref<any[]>([]);
const addError = ref('');
const addGroup = ref('');
const adding = ref(false);
const addInputEl = ref<HTMLInputElement | null>(null);
const tradeOpen = ref(false);
const sellOpen = ref(false);
const tradeMode = ref<'buy' | 'sell'>('buy');
const tradeTarget = ref<QuoteRow | null>(null);
const holdQty = ref<number | null>(null);

function loadCols(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem('wb.cols') || 'null');
    if (Array.isArray(raw) && raw.length) return raw.filter(k => ALL_COLUMNS.some(c => c.key === k));
  } catch (e) { /* ignore */ }
  return DEFAULT_COLS.slice();
}
function toggleCol(k: string) {
  const cur = visibleCols.value.slice();
  const i = cur.indexOf(k);
  if (i >= 0) cur.splice(i, 1); else cur.push(k);
  if (!cur.includes('code')) cur.unshift('code');
  visibleCols.value = cur;
  localStorage.setItem('wb.cols', JSON.stringify(cur));
}
function resetCols() { visibleCols.value = DEFAULT_COLS.slice(); localStorage.setItem('wb.cols', JSON.stringify(DEFAULT_COLS)); }
const cols = computed(() => ALL_COLUMNS.filter(c => visibleCols.value.includes(c.key)));
function colStyle(c: any) { return c.width ? { width: c.width + 'px', minWidth: c.width + 'px' } : {}; }

const loadingInitial = computed(() => !quotes.rows.length && (quotes.loading || !app.ready));
const statusFilters = [
  { key: 'all', label: '全部' },
  { key: 'risk', label: '硬风控' },
  { key: 'observe', label: '观察' },
  { key: 'broken', label: '破位' },
  { key: 'limit', label: '涨跌停' },
];

const groupChips = computed(() => {
  const rows = quotes.rows;
  const out: { key: string; label: string; count: number }[] = [{ key: 'all', label: '全部', count: rows.length }];
  const heldCount = rows.filter(r => r.held).length;
  if (heldCount) out.push({ key: '__held', label: '持仓', count: heldCount });
  const m = new Map<string, number>();
  for (const r of rows) {
    const g = r.groupName || '默认';
    if (g === '持仓') continue;
    m.set(g, (m.get(g) || 0) + 1);
  }
  for (const [name, count] of m.entries()) out.push({ key: name, label: name, count });
  return out;
});

const STATUS_RANK: Record<string, number> = { critical: 0, warn: 1, info: 2, observe: 3, noquote: 4, frozen: 5, board: 6, '': 9 };
const sortGetters: Record<string, (r: QuoteRow) => any> = {
  code: r => r.code,
  name: r => r.name || '',
  price: r => r.price,
  pct: r => r.pct,
  change: r => r.change,
  volumeRatio: r => r.volumeRatio,
  turnoverRate: r => r.turnoverRate,
  amount: r => r.amount,
  distSupPct: r => r.distSupPct,
  distResPct: r => r.distResPct,
  stop: r => r.stop,
  distStopPct: r => r.distStopPct,
  score: r => r.score,
  signalLabel: r => r.signalGrade || r.signalLabel || '',
  status: r => STATUS_RANK[r.status || ''] ?? 9,
};

const visibleRows = computed(() => {
  const q = search.value.trim().toLowerCase();
  let list = quotes.rows.filter(r => {
    if (group.value === '__held') { if (!r.held) return false; }
    else if (group.value !== 'all') { if ((r.groupName || '默认') !== group.value) return false; }
    if (q) {
      const hay = `${r.code} ${r.name || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (statusFilter.value === 'risk') {
      if (!(r.stopBroken || ['critical', 'warn', 'info'].includes(r.status))) return false;
    } else if (statusFilter.value === 'observe') {
      if (!(r.status === 'observe' || (r.observeKinds && r.observeKinds.length))) return false;
    } else if (statusFilter.value === 'broken') {
      if (!(r.stopBroken || r.cond?.stop || r.cond?.support)) return false;
    } else if (statusFilter.value === 'limit') {
      if (!(r.cond?.limitUp || r.cond?.limitDown)) return false;
    }
    return true;
  });
  if (lockSort.value) return list;
  const getter = sortGetters[sortKey.value] || sortGetters.code;
  return list.slice().sort((a, b) => {
    const va = getter(a), vb = getter(b);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    if (typeof va === 'string' || typeof vb === 'string') return String(va).localeCompare(String(vb)) * sortDir.value;
    return (va - vb) * sortDir.value;
  });
});

const poolStats = computed(() => {
  const rows = quotes.rows.filter(r => !r.isBoard);
  let up = 0, down = 0, flat = 0, sumPct = 0, cnt = 0, sumScore = 0, scored = 0, bull = 0, bear = 0;
  for (const r of rows) {
    const pct = Number(r.pct);
    if (Number.isFinite(pct) && r.pct != null) {
      if (pct > 0) up++; else if (pct < 0) down++; else flat++;
      sumPct += pct; cnt++;
    }
    if (r.score != null) {
      sumScore += Number(r.score); scored++;
      if (r.score >= 60) bull++; else if (r.score <= 40) bear++;
    }
  }
  const today = quotes.date;
  const todaysAlerts = quotes.alerts.filter(a => !today || !a.tradeDate || a.tradeDate === today);
  return {
    total: rows.length, up, down, flat,
    avgPct: cnt ? sumPct / cnt : null,
    avgScore: scored ? sumScore / scored : null, scored, bull, bear,
    unacked: quotes.alerts.filter(a => !a.acked && a.category !== 'observe').length,
    broken: rows.filter(r => r.stopBroken).length,
    observeCount: quotes.observeFeed.length,
    alertsToday: todaysAlerts.length,
  };
});
function heatClass(v: any): string {
  const n = Number(v);
  if (!Number.isFinite(n) || n === 0) return '';
  const a = Math.abs(n);
  return a >= 6 ? 'heat-3' : a >= 3 ? 'heat-2' : 'heat-1';
}
function vrWidth(v: any): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.max(6, Math.min(100, (n / 3) * 100));
}
function setSort(key: string) {
  if (lockSort.value) lockSort.value = false;
  if (sortKey.value === key) sortDir.value = -sortDir.value;
  else { sortKey.value = key; sortDir.value = key === 'pct' || key === 'score' || key === 'amount' ? -1 : 1; }
  localStorage.setItem('wb.sortKey', sortKey.value);
  localStorage.setItem('wb.sortDir', String(sortDir.value));
}
function toggleLockSort() {
  lockSort.value = !lockSort.value;
  localStorage.setItem('wb.lockSort', lockSort.value ? '1' : '0');
  if (!lockSort.value) { /* 恢复实时排序立即生效 */ }
}
function clearFilters() { search.value = ''; statusFilter.value = 'all'; group.value = 'all'; }
function near(v: any, th: number) { return v != null && Math.abs(Number(v)) <= th; }
function gradeBadge(g: any) {
  const t = SIGNAL_GRADE_TONE[g];
  if (t === 'up') return 'up';
  if (t === 'down') return 'down';
  if (t === 'warn') return 'warn';
  return '';
}

const phaseHint = computed(() => {
  const p = quotes.phase || app.phase;
  if (p === 'pre') return '盘前时段：等待集合竞价（09:15 开始），盘中告警不会触发。';
  if (p === 'auction') return '集合竞价时段：仅记录状态，连续竞价开始后才触发盘中告警。';
  if (p === 'lunch') return '午间休市（11:30–13:00）：保留上午数据，13:00 恢复轮询。';
  if (p === 'post') return `已收盘：当前显示收盘数据（${quotes.date || ''}），后台正在/已完成日终量化任务。`;
  if (p === 'weekend') return '周末休市：显示最近交易日数据，后台量化任务仍可手动触发。';
  return '';
});

const selectedRow = computed(() => quotes.byCode[selectedCode.value] || null);
const canAddWatch = computed(() => {
  const r = selectedRow.value;
  if (!r) return false;
  return r.held && r.groupName === '持仓';
});
const canRemoveWatch = computed(() => {
  const r = selectedRow.value;
  if (!r) return false;
  return !(r.held && r.groupName === '持仓');
});

function selectRow(r: QuoteRow) { drawerOpen.value = true; selectedCode.value = r.code; loadTrend(r.code); }
watch(selectedCode, code => {
  if (!drawerOpen.value || !code) return;
  loadTrend(code);
});
watch(drawerOpen, open => {
  if (open && selectedCode.value) loadTrend(selectedCode.value);
});
let trendFor = '';
async function loadTrend(code: string, force = false) {
  if (!force && trendFor === code && (trendLoading.value || trendData.value.length > 0) && !trendError.value) return;
  trendFor = code;
  trendLoading.value = true; trendError.value = '';
  trendData.value = [];
  try {
    const r = await api.get(`/trend/${code}`, { count: 0, refresh: force ? 1 : undefined });
    if (trendFor !== code) return;
    trendData.value = r?.points || [];
  } catch (e: any) { if (trendFor === code) { trendError.value = e.message || '分时加载失败'; trendData.value = []; } }
  finally { if (trendFor === code) trendLoading.value = false; }
}
function openDetail(code: string) { router.push({ path: `/stock/${code}`, query: { from: 'monitor' } }); }
function togglePause() { if (quotes.paused) quotes.resume(); else quotes.pause(); }
function openAddModal() {
  addKeyword.value = ''; addCandidates.value = []; addError.value = '';
  addModalOpen.value = true;
  nextTick(() => addInputEl.value?.focus());
}
async function doAddSearch() {
  const kw = addKeyword.value.trim();
  if (!kw) return;
  addError.value = ''; adding.value = true;
  try {
    if (/^\d{6}$/.test(kw)) {
      await addOne({ code: kw, name: '' });
      adding.value = false;
      return;
    }
    const rows = await api.get('/search', { q: kw });
    addCandidates.value = rows || [];
    if (!rows || !rows.length) addError.value = '未找到匹配股票（名称搜索需要 Bridge 在线，也可直接输入 6 位代码）';
  } catch (e: any) {
    addError.value = `搜索失败：${e.message}。可直接输入 6 位代码添加。`;
  } finally { adding.value = false; }
}
async function addOne(c: any) {
  adding.value = true; addError.value = '';
  try {
    await api.post('/watchlist', { code: c.code, name: c.name || undefined, groupName: addGroup.value.trim() || undefined });
    app.toast({ level: 'success', title: `已加入自选 ${c.code}${c.name ? ' ' + c.name : ''}` });
    addModalOpen.value = false;
    await quotes.reload();
  } catch (e: any) { addError.value = e.message || '添加失败'; }
  finally { adding.value = false; }
}
async function addSelectedToWatch() {
  const r = selectedRow.value; if (!r) return;
  try {
    await api.post('/watchlist', { code: r.code, name: r.name || undefined });
    app.toast({ level: 'success', title: `已加入自选 ${r.code}` });
    await quotes.reload();
  } catch (e: any) { app.toast({ level: 'warn', title: '加入自选失败', message: e.message }); }
}
async function removeSelectedFromWatch() {
  const r = selectedRow.value; if (!r) return;
  try {
    await api.del(`/watchlist/${r.code}`);
    app.toast({ level: 'success', title: `已移除自选 ${r.code}（持仓不受影响）` });
    if (!r.held) { drawerOpen.value = false; selectedCode.value = ''; }
    await quotes.reload();
  } catch (e: any) { app.toast({ level: 'warn', title: '移除失败', message: e.message }); }
}
async function openTrade(row: QuoteRow) {
  if (!row.held) {
    tradeTarget.value = row; tradeMode.value = 'buy';
    tradeOpen.value = true;
    return;
  }
  try {
    const pos = await api.get('/positions');
    const p = (pos.positions || []).find((x: any) => x.code === row.code);
    if (!p || !(p.qty > 0)) { app.toast({ level: 'info', title: `未找到 ${row.code} 的持仓` }); return; }
    tradeTarget.value = row; tradeMode.value = 'sell';
    holdQty.value = p.qty;
    sellOpen.value = true;
  } catch (e: any) { app.toast({ level: 'warn', title: '获取持仓失败', message: e.message }); }
}
function openBuySelected() {
  const r = selectedRow.value; if (!r) return;
  tradeTarget.value = r; tradeOpen.value = true;
}
async function onTradeDone() {
  await quotes.reload();
  app.dismissToast(''); // no-op
}
function onDrawerKey(e: KeyboardEvent) {
  if (e.defaultPrevented || isTyping(e) || app.commandOpen) return;
  const target = e.target as HTMLElement;
  const interactive = target && (target.tagName === 'BUTTON' || target.tagName === 'A' || target.getAttribute?.('role') === 'button');
  if (e.key === 'Escape') {
    if (document.querySelector('.overlay-backdrop')) return; // 交给弹窗自身处理
    if (drawerOpen.value) drawerOpen.value = false;
    else if (showCols.value) showCols.value = false;
    return;
  }
  if (interactive || document.querySelector('.overlay-backdrop, .cmdk-backdrop')) return;
  if (e.key === '/' && route.name === 'monitor') {
    e.preventDefault();
    filterEl.value?.focus();
    return;
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const list = visibleRows.value;
    if (!list.length) return;
    e.preventDefault();
    const cur = list.findIndex(r => r.code === selectedCode.value);
    const next = e.key === 'ArrowDown' ? Math.min(list.length - 1, cur + 1) : Math.max(0, cur - 1);
    const row = list[cur < 0 ? 0 : next];
    if (row) { selectedCode.value = row.code; drawerOpen.value = true; }
    return;
  }
  if (e.key === 'Enter' && selectedCode.value) {
    e.preventDefault();
    openDetail(selectedCode.value);
  }
}
function isTyping(e: KeyboardEvent) {
  const el = e.target as HTMLElement;
  return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
}

onMounted(() => window.addEventListener('keydown', onDrawerKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onDrawerKey));
</script>

<style scoped>
.monitor-toolbar { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-bottom: 1px solid var(--border-subtle); flex-wrap: wrap; }
.monitor-foot { display: flex; align-items: center; gap: 12px; padding: 6px 10px; font-size: 11.5px; color: var(--text-secondary); border-top: 1px solid var(--border-subtle); }
.sticky-col { position: sticky; left: 0; background: var(--bg-surface); z-index: 2; min-width: 178px; max-width: 214px; }
.monitor-table th, .monitor-table td { padding-left: 5px; padding-right: 5px; }
.pool-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-bottom: 10px; }
.stat-card { background: var(--bg-surface); border: 1px solid var(--border-subtle); border-radius: var(--radius-panel); padding: 10px 12px; box-shadow: var(--shadow-panel); min-width: 0; }
.stat-label { font-size: 11px; color: var(--text-tertiary); letter-spacing: 0.04em; }
.stat-main { display: flex; align-items: baseline; gap: 6px; margin-top: 4px; font-size: 19px; font-weight: 600; font-family: var(--font-mono); letter-spacing: -0.02em; line-height: 1.2; }
.stat-unit { font-family: var(--font-ui); font-size: 11.5px; font-weight: 400; color: var(--text-secondary); margin-right: 4px; letter-spacing: 0; }
.stat-flat { font-family: var(--font-ui); font-size: 11.5px; color: var(--text-tertiary); font-weight: 400; margin-left: 2px; letter-spacing: 0; }
.stat-sub { font-size: 11.5px; color: var(--text-secondary); margin-top: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.stat-main .badge { align-self: center; }
.sep { color: var(--text-tertiary); font-weight: 400; }
.sym-cell { display: flex; align-items: center; gap: 6px; min-width: 0; }
.code-txt { color: var(--text-secondary); font-size: 12px; flex: none; }
.name-txt { color: var(--text-primary); font-weight: 500; max-width: 96px; }
.mini-tag { font-size: 10px; line-height: 15px; height: 16px; padding: 0 4px; border-radius: 3px; background: var(--bg-surface-raised); border: 1px solid var(--border-subtle); color: var(--text-secondary); flex: none; }
.mini-tag.accent { color: var(--accent); background: var(--accent-muted); border-color: transparent; }
.mini-tag.warn { color: var(--risk-warn); }
.grp-txt { font-size: 10.5px; color: var(--text-tertiary); max-width: 60px; }
.price-cell { font-weight: 550; font-size: 13px; }

.pct-pill { display: inline-flex; justify-content: center; min-width: 58px; padding: 2px 5px; border-radius: 5px; font-size: 11.5px; font-weight: 500; font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
.pct-pill.up { color: var(--market-up); background: var(--market-up-bg); }
.pct-pill.down { color: var(--market-down); background: var(--market-down-bg); }
.pct-pill.flat { color: var(--market-flat); background: var(--bg-inset); }
.pct-pill.up.heat-1 { background: color-mix(in srgb, var(--market-up) 10%, transparent); }
.pct-pill.up.heat-2 { background: color-mix(in srgb, var(--market-up) 17%, transparent); }
.pct-pill.up.heat-3 { background: color-mix(in srgb, var(--market-up) 25%, transparent); }
.pct-pill.down.heat-1 { background: color-mix(in srgb, var(--market-down) 10%, transparent); }
.pct-pill.down.heat-2 { background: color-mix(in srgb, var(--market-down) 17%, transparent); }
.pct-pill.down.heat-3 { background: color-mix(in srgb, var(--market-down) 25%, transparent); }
.vr-cell { display: inline-flex; align-items: center; gap: 6px; justify-content: flex-end; }
.mini-track { width: 22px; height: 4px; border-radius: 2px; background: var(--bg-inset); overflow: hidden; display: inline-block; }
.mini-track i { display: block; height: 100%; background: var(--text-tertiary); border-radius: 2px; }
.mini-track i.hot { background: var(--risk-warn); }
tr:hover .sticky-col { background: var(--bg-surface-raised); }
tr.selected .sticky-col { background: var(--bg-surface-raised); }
th.sticky-col { background: var(--bg-surface-raised); z-index: 12; }

.score-cell { display: inline-flex; align-items: center; gap: 6px; justify-content: flex-end; }
.score-bar { width: 34px; height: 5px; background: var(--bg-inset); border-radius: 2px; overflow: hidden; display: inline-block; }
.score-bar i { display: block; height: 100%; background: var(--text-tertiary); }
.score-bar i.up { background: var(--market-up); }
.score-bar i.down { background: var(--market-down); }
.cols-pop { position: absolute; right: 0; top: 34px; width: 200px; z-index: 60; box-shadow: var(--shadow-overlay); }
.quote-mini-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px 12px; font-size: 11.5px; }
.quote-mini-grid > div { display: flex; flex-direction: column; gap: 1px; }
.quote-mini-grid b { font-weight: 500; font-size: 12.5px; color: var(--text-primary); }
.ref-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.ref-card { background: var(--bg-inset); border: 1px solid var(--border-subtle); border-radius: var(--radius-panel); padding: 8px 10px; display: flex; flex-direction: column; gap: 2px; }
.ref-card b { font-size: 15px; font-weight: 600; }
.ref-card.danger { border-color: rgba(255, 92, 92, 0.4); }
.feature-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin-top: 10px; font-size: 11.5px; }
.feature-grid > div { display: flex; flex-direction: column; gap: 1px; }
.feature-grid b { font-size: 12.5px; font-weight: 500; }
.observe-row { display: flex; align-items: center; gap: 8px; padding: 4px 4px; border-radius: 3px; cursor: pointer; font-size: 12px; }
.observe-row:hover { background: var(--bg-hover); }
.add-candidate { padding: 6px 8px; border-radius: 4px; cursor: pointer; gap: 8px; font-size: 12.5px; }
.add-candidate:hover { background: var(--bg-hover); }
@media (max-width: 1100px) {
  .pool-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 767px) {
  .pool-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .stat-card { padding: 8px 10px; }
  .stat-main { font-size: 16px; }
  .sticky-col { min-width: 160px; }
  .quote-mini-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .feature-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>

<style scoped>
.monitor-page .page-head { gap: 8px; }
.page-icon-btn { border: 1px solid var(--border-default); background: var(--bg-surface-raised); width: 28px; height: 28px; }
.page-icon-btn:hover { border-color: var(--border-strong); }
@media (max-width: 767px) {
  .sticky-col { min-width: 150px; max-width: 170px; }
  .name-txt { max-width: 74px; }
}
</style>
