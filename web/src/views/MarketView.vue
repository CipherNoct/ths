<template>
  <div class="page">
    <div class="page-head">
      <h1 class="page-title">市场情绪</h1>
      <span class="page-desc" v-if="market.lastUpdated">最近更新 {{ fmtTime(market.lastUpdated) }}</span>
      <div class="spacer"></div>
      <button class="btn btn-sm" @click="refreshAll" :disabled="market.loading"><RefreshCw :size="13" />{{ market.loading ? '刷新中…' : '刷新数据' }}</button>
    </div>
    <div v-if="market.error" class="warn-banner">{{ market.error }}</div>
    <div class="tabs" style="margin-bottom:10px">
      <button v-for="t in tabs" :key="t.key" class="tab" :class="{ active: tab === t.key }" @click="switchTab(t.key)">{{ t.label }}</button>
    </div>

    <!-- 指数情绪 -->
    <template v-if="tab === 'indices'">
      <div v-if="market.loading && !market.market" class="skeleton" style="height:120px;margin-bottom:10px"></div>
      <div class="grid-4" style="margin-bottom:10px" v-if="market.market">
        <div v-for="idx in market.market.indices || []" :key="idx.code" class="panel" style="padding:12px">
          <div class="row justify-between"><span class="muted">{{ idx.name }}</span><span class="mono tertiary">{{ idx.code }}</span></div>
          <div class="row justify-between" style="margin-top:5px;align-items:center;gap:8px">
            <div class="row" style="gap:8px;align-items:baseline;flex-wrap:wrap">
              <span class="mono" style="font-size:23px;font-weight:600;letter-spacing:-.02em" :class="tone(idx.pct)">{{ fmtPrice(idx.price) }}</span>
              <span class="mono" :class="tone(idx.pct)">{{ fmtPct(idx.pct) }}</span>
            </div>
            <Sparkline v-if="sparkOf(idx.code)?.length" :values="sparkOf(idx.code)" :prev-close="idx.prevClose" :width="96" :height="32" />
          </div>
          <div class="row muted" style="gap:10px;margin-top:4px;font-size:11.5px">
            <span>开 {{ fmtPrice(idx.open) }}</span><span>高 {{ fmtPrice(idx.high) }}</span><span>低 {{ fmtPrice(idx.low) }}</span>
          </div>
          <div class="row justify-between" style="margin-top:8px;font-size:11.5px">
            <span class="muted">成交额 <b class="mono">{{ fmtAmount(idx.amount) }}</b></span>
            <span class="muted">涨/跌 <b class="mono up">{{ idx.up ?? '—' }}</b> / <b class="mono down">{{ idx.down ?? '—' }}</b></span>
          </div>
        </div>
      </div>

      <div class="grid-2" style="margin-bottom:10px" v-if="market.market">
        <div class="panel">
          <div class="panel-head"><span class="panel-title">市场宽度</span><span class="badge" :class="moodBadge">{{ market.mood }}</span><div class="spacer"></div><span class="tertiary" style="font-size:11px">{{ market.market.market?.updateTime || '' }}</span></div>
          <div class="panel-body">
            <div class="breadth-bar">
              <div class="up" :style="{ width: breadthPct.up + '%' }"><span v-if="breadthPct.up > 12">{{ market.market.market?.totalUp }}</span></div>
              <div class="flat" :style="{ width: breadthPct.flat + '%' }"></div>
              <div class="down" :style="{ width: breadthPct.down + '%' }"><span v-if="breadthPct.down > 12">{{ market.market.market?.totalDown }}</span></div>
            </div>
            <div class="row justify-between" style="margin-top:8px;font-size:12px">
              <span class="up">上涨 {{ market.market.market?.totalUp ?? '—' }}</span>
              <span class="down">下跌 {{ market.market.market?.totalDown ?? '—' }}</span>
              <span class="muted">两市成交额 <b class="mono">{{ fmtAmount(market.market.market?.totalAmount) }}</b></span>
            </div>
            <div class="tertiary" style="font-size:11px;margin-top:6px">口径：沪深两市合计（创业板为深市子集，不重复计入）；涨跌家数为各市场证券合计，含基金/债券等。</div>
          </div>
        </div>
        <div class="panel">
          <div class="panel-head"><span class="panel-title">环境仓位系数</span><span class="badge" :class="envBadge">{{ market.environment?.factor?.level || '—' }}</span></div>
          <div class="panel-body">
            <div class="row" style="gap:20px;align-items:baseline" v-if="market.environment?.factor">
              <div><span class="muted" style="font-size:11.5px">系数</span><div class="mono" style="font-size:26px;font-weight:600">{{ market.environment.factor.factor.toFixed(1) }}</div></div>
              <div><span class="muted" style="font-size:11.5px">建议总仓上限</span><div class="mono" style="font-size:20px">{{ market.environment.factor.maxPositionPct }}%</div></div>
              <div><span class="muted" style="font-size:11.5px">单票上限</span><div class="mono" style="font-size:20px">{{ market.environment.factor.singleStockPct }}%</div></div>
            </div>
            <div class="muted" style="margin-top:8px;font-size:12px" v-if="market.environment?.factor">{{ market.environment.factor.reason }}</div>
            <div v-else class="muted">加载中…</div>
            <div class="tertiary" style="font-size:11px;margin-top:6px">逻辑：普跌收紧 0.5 / 分化 0.8 / 普涨 1.0；上证与创业板均跌破 MA20 再降一档。</div>
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><span class="panel-title">指数趋势（不逆大盘第一关）</span><span class="page-desc">日 K 来自同花顺直连；MA20 站上/跌破判定</span></div>
        <div class="panel-body">
          <div class="grid-2">
            <div v-for="it in market.index" :key="it.code" class="index-card">
              <div class="row justify-between">
                <div class="row" style="gap:8px"><b>{{ it.name }}</b><span class="mono tertiary">{{ it.code }}</span></div>
                <span v-if="it.trend" class="badge" :class="it.trend.aboveMA20 ? 'up' : 'down'">{{ it.trend.aboveMA20 ? '站上 MA20' : '跌破 MA20' }}</span>
                <span v-else class="badge warn">数据不足</span>
              </div>
              <div v-if="it.trend" class="col" style="gap:4px;margin-top:8px;font-size:12px">
                <div class="row wrap" style="gap:12px">
                  <span class="muted">收盘 <b class="mono">{{ fmtPrice(it.trend.close) }}</b></span>
                  <span class="muted">MA20 距离 <b class="mono" :class="tone(it.trend.maGapPct)">{{ fmtPct(it.trend.maGapPct) }}</b></span>
                  <span class="muted">近5日 <b class="mono" :class="tone(it.trend.ret5Pct)">{{ fmtPct(it.trend.ret5Pct) }}</b></span>
                  <span class="muted">均线 <b>{{ it.trend.maAlignment }}</b></span>
                </div>
                <div class="row wrap" style="gap:12px">
                  <span class="muted">支撑 <b class="mono">{{ fmtPrice(it.trend.support) }}</b></span>
                  <span class="muted">压力 <b class="mono">{{ fmtPrice(it.trend.resistance) }}</b></span>
                  <span class="muted">MA5/10/20/60 <b class="mono">{{ fmtPrice(it.trend.ma5) }} / {{ fmtPrice(it.trend.ma10) }} / {{ fmtPrice(it.trend.ma20) }} / {{ fmtPrice(it.trend.ma60) }}</b></span>
                </div>
                <div class="row justify-between" style="align-items:flex-end">
                  <div class="tertiary" style="font-size:11px">数据日期 {{ it.trend.date }} · 实时 {{ fmtPrice(it.live?.price) }} {{ fmtPct(it.live?.pct) }}</div>
                  <Sparkline v-if="sparkOf(it.code, 45)?.length" :values="sparkOf(it.code, 45)" :prev-close="it.live?.prevClose" :width="132" :height="32" />
                </div>
              </div>
              <div v-else class="muted" style="margin-top:8px">{{ it.error || '日K数据不足 20 根' }}</div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- 板块强弱 -->
    <template v-else-if="tab === 'sectors'">
      <div class="panel">
        <div class="panel-head" style="flex-wrap:wrap;gap:8px">
          <div class="segmented">
            <button :class="{ active: sectorType === 'industry' }" @click="switchSectorType('industry')">行业板块</button>
            <button :class="{ active: sectorType === 'concept' }" @click="switchSectorType('concept')">概念热点</button>
          </div>
          <template v-if="sectorType === 'industry'">
            <select v-model="sectorSort" class="select" style="height:28px" @change="loadSectorData(false)">
              <option value="pct">按涨跌幅</option><option value="netIn">按净流入</option><option value="amount">按成交额</option><option value="up">按上涨家数</option>
            </select>
          </template>
          <div class="spacer"></div>
          <button class="btn btn-sm" @click="loadSectorData(true)"><RefreshCw :size="13" />刷新</button>
        </div>
        <div class="panel-body" v-if="sectorType === 'industry'">
          <div v-if="!sectorRows.length" class="empty-state">加载板块数据…</div>
          <template v-else>
            <div class="grid-2" style="grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);align-items:start">
              <SectorTreemap :rows="sectorRows" :height="440" @select="r => selectedSector = r" />
              <div>
                <div v-if="selectedSector" class="panel" style="padding:10px;margin-bottom:8px;background:var(--bg-inset)">
                  <div class="row justify-between"><b>{{ selectedSector.name }}</b><span class="mono tertiary">{{ selectedSector.code }}</span></div>
                  <div class="row wrap" style="gap:12px;margin-top:6px;font-size:12px">
                    <span>涨跌 <b class="mono" :class="tone(selectedSector.pct)">{{ fmtPct(selectedSector.pct) }}</b></span>
                    <span>净流入 <b class="mono" :class="tone(selectedSector.netIn)">{{ selectedSector.netIn != null ? selectedSector.netIn + '亿' : '—' }}</b></span>
                    <span>成交额 <b class="mono">{{ selectedSector.amount != null ? selectedSector.amount + '亿' : '—' }}</b></span>
                    <span>领涨股 <router-link v-if="selectedSector.leadCode" :to="`/stock/${selectedSector.leadCode}`" class="mono">{{ selectedSector.leadName }}</router-link> <b class="mono up">{{ selectedSector.leadPct != null ? selectedSector.leadPct + '%' : '' }}</b></span>
                  </div>
                </div>
                <div class="dt-wrap" style="max-height:420px">
                  <table class="dt">
                    <thead><tr><th>#</th><th>板块</th><th class="num">涨跌%</th><th class="num">净流入</th><th class="num">成交额</th><th>领涨股</th></tr></thead>
                    <tbody>
                      <tr v-for="r in sectorRows" :key="r.code || r.name" class="clickable" :class="{ selected: selectedSector?.code === r.code }" @click="selectedSector = r">
                        <td class="mono tertiary">{{ r.rank ?? '—' }}</td><td>{{ r.name }}</td>
                        <td class="num mono" :class="tone(r.pct)">{{ fmtPct(r.pct) }}</td>
                        <td class="num mono" :class="tone(r.netIn)">{{ r.netIn != null ? (r.netIn > 0 ? '+' : '') + r.netIn + '亿' : '—' }}</td>
                        <td class="num mono">{{ r.amount != null ? r.amount + '亿' : '—' }}</td>
                        <td><router-link v-if="r.leadCode" :to="`/stock/${r.leadCode}`" @click.stop>{{ r.leadName }} <span class="mono" :class="tone(r.leadPct)">{{ fmtPct(r.leadPct) }}</span></router-link><span v-else class="tertiary">—</span></td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </template>
        </div>
        <div class="panel-body" v-else>
          <div v-if="!market.sectorsConcept.length" class="empty-state">加载概念数据…（概念为题材事件日历）</div>
          <div class="dt-wrap" v-else style="max-height:520px">
            <table class="dt">
              <thead><tr><th>日期</th><th>概念</th><th>驱动事件</th><th>龙头股</th><th class="num">成分数</th></tr></thead>
              <tbody>
                <tr v-for="(r, i) in market.sectorsConcept" :key="i">
                  <td class="mono muted">{{ r.date || '—' }}</td><td>{{ r.name }}</td><td style="white-space:normal;min-width:260px">{{ r.event || '—' }}</td>
                  <td>{{ r.leader || '—' }}</td><td class="num mono">{{ r.memberCount ?? '—' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </template>

    <!-- 资金流 -->
    <template v-else-if="tab === 'fundflow'">
      <div class="panel">
        <div class="panel-head"><span class="panel-title">主力资金净流入排行</span><span class="page-desc">按主力净额降序 · 页面只含当日强势股资金榜</span><div class="spacer"></div><button class="btn btn-sm" @click="loadFundflow(true)"><RefreshCw :size="13" />刷新</button></div>
        <div class="panel-body">
          <div v-if="!market.fundflow.length" class="empty-state">加载资金流数据…</div>
          <template v-else>
            <div class="grid-2" style="grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);align-items:start">
              <FlowBar :rows="market.fundflow.slice(0, 15)" :height="420" />
              <div class="dt-wrap" style="max-height:420px">
                <table class="dt">
                  <thead><tr><th>#</th><th>代码</th><th>名称</th><th class="num">现价</th><th class="num">涨跌%</th><th class="num">换手%</th><th class="num">主力净流入</th></tr></thead>
                  <tbody>
                    <tr v-for="r in market.fundflow" :key="r.code">
                      <td class="mono tertiary">{{ r.rank }}</td>
                      <td class="mono"><router-link :to="`/stock/${r.code}`">{{ r.code }}</router-link></td>
                      <td>{{ r.name }}</td>
                      <td class="num mono">{{ fmtPriceFor(r.price, r.code) }}</td>
                      <td class="num mono" :class="tone(r.pct)">{{ fmtPct(r.pct) }}</td>
                      <td class="num mono">{{ r.turnoverRate != null ? fmtNum(r.turnoverRate) + '%' : '—' }}</td>
                      <td class="num mono" :class="tone(r.net)">{{ fmtAmount(r.net) }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </template>
        </div>
      </div>
    </template>

    <!-- 龙虎榜 -->
    <template v-else-if="tab === 'lhb'">
      <div class="panel">
        <div class="panel-head"><span class="panel-title">龙虎榜（营业部席位 / 机构游资）</span><div class="spacer"></div><button class="btn btn-sm" @click="loadLhb(true)"><RefreshCw :size="13" />刷新</button></div>
        <div class="panel-body">
          <div v-if="lhbLoading" class="empty-state">加载龙虎榜…</div>
          <div v-else-if="!market.lhb.length" class="empty-state">暂无龙虎榜数据（盘前或接口尚未更新）</div>
          <div v-else class="dt-wrap" style="max-height:520px">
            <table class="dt">
              <thead><tr><th>代码</th><th>名称</th><th>上榜原因</th><th class="num">净额(万)</th><th class="num">买额(万)</th><th class="num">卖额(万)</th><th>买入Top1</th><th>卖出Top1</th></tr></thead>
              <tbody>
                <tr v-for="(r, i) in market.lhb" :key="r.code + i">
                  <td class="mono"><router-link :to="`/stock/${r.code}`">{{ r.code }}</router-link></td>
                  <td>{{ r.name }}</td>
                  <td style="white-space:normal;max-width:220px">{{ r.reason || '—' }}</td>
                  <td class="num mono" :class="tone(r.net)">{{ r.net != null ? fmtNum(r.net, 0) : '—' }}</td>
                  <td class="num mono">{{ r.buyTotal != null ? fmtNum(r.buyTotal, 0) : '—' }}</td>
                  <td class="num mono">{{ r.sellTotal != null ? fmtNum(r.sellTotal, 0) : '—' }}</td>
                  <td class="muted ellipsis" style="max-width:170px">{{ r.buyDealers?.[0]?.name || '—' }}</td>
                  <td class="muted ellipsis" style="max-width:170px">{{ r.sellDealers?.[0]?.name || '—' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </template>

    <!-- 排行榜 -->
    <template v-else-if="tab === 'rank'">
      <div class="panel">
        <div class="panel-head" style="gap:8px;flex-wrap:wrap">
          <span class="panel-title">排行 / 技术形态选股</span>
          <select v-model="rankKind" class="select" style="height:28px" @change="loadRank">
            <option v-for="k in rankKinds" :key="k.key" :value="k.key">{{ k.label }}</option>
          </select>
          <div class="spacer"></div>
          <button class="btn btn-sm" @click="loadRank"><RefreshCw :size="13" />刷新</button>
        </div>
        <div class="panel-body">
          <div v-if="rankLoading" class="empty-state">加载排行数据…</div>
          <div v-else-if="!rankRows.length" class="empty-state">暂无数据（盘前或接口尚未更新）</div>
          <div v-else class="dt-wrap" style="max-height:560px">
            <table class="dt">
              <thead>
                <tr>
                  <th>#</th><th>代码</th><th>名称</th>
                  <th v-if="rankKind === 'zdfph'" class="num">现价</th>
                  <th v-if="rankKind === 'zdfph'" class="num">今日</th>
                  <th v-if="rankKind === 'zdfph'" class="num">三日</th>
                  <th v-if="rankKind === 'zdfph'" class="num">五日</th>
                  <th v-if="rankKind === 'zdfph'" class="num">换手</th>
                  <th v-if="rankKind === 'zdfph'" class="num">净流入</th>
                  <th v-for="(c, ci) in rankDynCols" :key="ci">{{ c }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(r, i) in rankRows" :key="r.code + i">
                  <td class="mono tertiary">{{ r.rank ?? i + 1 }}</td>
                  <td class="mono"><router-link :to="`/stock/${r.code}`">{{ r.code }}</router-link></td>
                  <td>{{ r.name }}</td>
                  <template v-if="rankKind === 'zdfph'">
                    <td class="num mono">{{ fmtPriceFor(r.price, r.code) }}</td>
                    <td class="num mono" :class="tone(r.zdf)">{{ fmtPct(r.zdf) }}</td>
                    <td class="num mono" :class="tone(r.zdf3)">{{ fmtPct(r.zdf3) }}</td>
                    <td class="num mono" :class="tone(r.zdf5)">{{ fmtPct(r.zdf5) }}</td>
                    <td class="num mono">{{ r.hsl != null ? fmtNum(r.hsl, 1) + '%' : '—' }}</td>
                    <td class="num mono" :class="tone(r.netIn)">{{ fmtAmount(r.netIn) }}</td>
                  </template>
                  <template v-else>
                    <td v-for="(c, ci) in rankDynCols" :key="ci" class="mono" :class="typeof r[c] === 'number' && /涨|跌|幅|%/.test(c) ? tone(r[c]) : ''">{{ typeof r[c] === 'number' ? fmtNum(r[c]) : (r[c] ?? '—') }}</td>
                  </template>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, nextTick } from 'vue';
import { RefreshCw } from 'lucide-vue-next';
import SectorTreemap from '@/charts/SectorTreemap.vue';
import FlowBar from '@/charts/FlowBar.vue';
import Sparkline from '@/components/Sparkline.vue';
import { useMarketStore } from '@/stores/market';
import { api } from '@/api/rest';
import { fmtPrice, fmtPriceFor, fmtPct, fmtAmount, fmtNum, fmtTime, tone } from '@/composables/useFormat';

const market = useMarketStore();
const tab = ref(new URLSearchParams(window.location.search).get('view') || 'indices');
const tabs = [
  { key: 'indices', label: '指数情绪' }, { key: 'sectors', label: '板块强弱' },
  { key: 'fundflow', label: '资金流' }, { key: 'lhb', label: '龙虎榜' }, { key: 'rank', label: '排行榜' },
];
const sectorType = ref<'industry' | 'concept'>('industry');
const sectorSort = ref('pct');
const selectedSector = ref<any>(null);
const sectorRows = computed(() => sectorType.value === 'concept' ? market.sectorsConcept : market.sectorsIndustry);
const lhbLoading = ref(false);
const rankKind = ref('zdfph');
const rankRows = ref<any[]>([]);
const rankLoading = ref(false);
const rankKinds = [
  { key: 'zdfph', label: '涨跌幅排行' }, { key: 'cxg', label: '创新高' }, { key: 'cxd', label: '创新低' },
  { key: 'lxsz', label: '连续上涨' }, { key: 'lxxd', label: '连续下跌' }, { key: 'cxfl', label: '持续放量' },
  { key: 'cxsl', label: '持续缩量' }, { key: 'xstp', label: '向上突破' }, { key: 'xxtp', label: '向下突破' },
  { key: 'ljqs', label: '量价齐升' }, { key: 'ljqd', label: '量价齐跌' },
];

const moodBadge = computed(() => /普涨|涨多/.test(market.mood) ? 'up' : /普跌|跌多/.test(market.mood) ? 'down' : '');
const envBadge = computed(() => market.environment?.factor?.level === '进攻' ? 'success' : market.environment?.factor?.level === '防守' ? 'warn' : '');
const breadthPct = computed(() => {
  const m = market.market?.market || {};
  const up = Number(m.totalUp) || 0, down = Number(m.totalDown) || 0;
  const total = up + down || 1;
  return { up: (up / total) * 100, down: (down / total) * 100, flat: 0 };
});
const rankDynCols = computed(() => {
  const r = rankRows.value[0];
  if (!r) return [];
  if (rankKind.value === 'zdfph') return [];
  return Object.keys(r).filter(k => !['rank', 'code', 'name'].includes(k) && !/^col\d+/.test(k));
});

function sparkOf(code: string, n = 20): number[] {
  const it = (market.index || []).find((x: any) => x.code === code);
  const bars = it?.barsData || [];
  return bars.slice(-n).map((b: any) => Number(b.close)).filter((v: number) => Number.isFinite(v));
}
async function loadIndexBars() {
  await market.loadIndexWithBars();
}
async function refreshAll() {
  await market.loadAll({ refresh: true });
  await loadIndexBars();
  if (tab.value === 'sectors') await loadSectorData(true);
  else if (tab.value === 'fundflow') await loadFundflow(true);
  else if (tab.value === 'lhb') await loadLhb(true);
  else if (tab.value === 'rank') await loadRank();
}
async function loadSectorData(refresh = false) {
  const prevCode = selectedSector.value?.code;
  await market.loadSectors(sectorType.value, { refresh, sort: sectorSort.value });
  if (prevCode) selectedSector.value = (sectorRows.value || []).find((r: any) => r.code === prevCode) || null;
  else selectedSector.value = null;
}
function switchSectorType(t: 'industry' | 'concept') {
  sectorType.value = t;
  loadSectorData(false);
}
async function loadFundflow(refresh = false) {
  await api.get('/fundflow', { top: 30, refresh: refresh ? 1 : undefined }).then(r => { market.fundflow = r.rows || []; }).catch(() => {});
}
async function loadLhb(refresh = false) {
  lhbLoading.value = true;
  try { await market.loadLhb(20); } finally { lhbLoading.value = false; }
}
async function loadRank() {
  rankLoading.value = true;
  try {
    const r = await api.get('/rank', { kind: rankKind.value, top: 20 });
    rankRows.value = r.rows || [];
  } catch (e) { rankRows.value = []; }
  finally { rankLoading.value = false; }
}
function switchTab(t: string) {
  tab.value = t;
  window.history.replaceState({}, '', `/market?view=${t}`);
  if (t === 'sectors' && !sectorRows.value.length) loadSectorData(false);
  if (t === 'fundflow' && !market.fundflow.length) loadFundflow(false);
  if (t === 'lhb') loadLhb();
  if (t === 'rank') loadRank();
}
onMounted(async () => {
  await market.loadAll();
  await loadIndexBars();
  switchTab(tab.value);
});
</script>

<style scoped>
.breadth-bar { display: flex; height: 22px; border-radius: 4px; overflow: hidden; background: var(--bg-inset); font-family: var(--font-mono); font-size: 11px; }
.breadth-bar > div { display: flex; align-items: center; justify-content: center; color: #fff; min-width: 2px; transition: width var(--dur-med) var(--ease); }
.breadth-bar .up { background: var(--market-up); }
.breadth-bar .down { background: var(--market-down); }
.breadth-bar .flat { background: var(--market-flat); }
.index-card { background: var(--bg-inset); border: 1px solid var(--border-subtle); border-radius: var(--radius-panel); padding: 10px 12px; }
</style>
