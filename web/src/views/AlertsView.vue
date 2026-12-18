<template>
  <div class="page">
    <div class="page-head">
      <h1 class="page-title">告警与复盘中心</h1>
      <span class="page-desc">硬风控边沿告警 + 盘中观察提示 + 每日学习回路</span>
      <div class="spacer"></div>
      <button class="btn btn-sm" @click="refreshCurrent"><RefreshCw :size="13" />刷新</button>
    </div>
    <div class="tabs" style="margin-bottom:10px">
      <button v-for="t in tabItems" :key="t.key" class="tab" :class="{ active: tab === t.key }" @click="switchTab(t.key)">{{ t.label }}</button>
    </div>

    <!-- 实时告警 -->
    <template v-if="tab === 'alerts'">
      <div class="kpi-row">
        <div class="kpi-card"><div class="kpi-label">今日硬风控</div><div class="kpi-value">{{ summary?.risk ?? '—' }}</div><div class="kpi-sub">严重 {{ summary?.byLevel?.critical ?? 0 }} · 警告 {{ summary?.byLevel?.warn ?? 0 }} · 提示 {{ summary?.byLevel?.info ?? 0 }}</div></div>
        <div class="kpi-card"><div class="kpi-label">今日观察提示</div><div class="kpi-value">{{ summary?.observe ?? '—' }}</div><div class="kpi-sub">低优先级 · 非买卖指令</div></div>
        <div class="kpi-card"><div class="kpi-label">未确认</div><div class="kpi-value" :class="(summary?.unacked || 0) > 0 ? 'warn' : ''">{{ summary?.unacked ?? '—' }}</div><div class="kpi-sub">今日</div></div>
        <div class="kpi-card"><div class="kpi-label">破位持仓</div><div class="kpi-value" :class="(summary?.brokenPositions || 0) > 0 ? 'down' : ''">{{ summary?.brokenPositions ?? '—' }}</div><div class="kpi-sub">最长连续违规 {{ summary?.maxViolationStreak ?? 0 }} 天</div></div>
      </div>
      <div class="panel">
        <div class="panel-head" style="flex-wrap:wrap;gap:8px">
          <input v-model="filters.date" class="input" type="date" style="height:28px" @change="loadAlerts" />
          <div class="chips">
            <button v-for="c in categoryChips" :key="c.key" class="chip" :class="{ active: filters.category === c.key }" @click="filters.category = c.key; loadAlerts()">{{ c.label }}</button>
          </div>
          <select v-model="filters.level" class="select" style="height:28px" @change="loadAlerts">
            <option value="">全部等级</option><option value="critical">严重</option><option value="warn">警告</option><option value="info">提示</option><option value="observe">观察</option>
          </select>
          <select v-model="filters.acked" class="select" style="height:28px" @change="loadAlerts">
            <option value="">全部状态</option><option value="false">未确认</option><option value="true">已确认</option>
          </select>
          <input v-model="filters.code" class="input mono" style="width:110px;height:28px" placeholder="代码" @keydown.enter="loadAlerts" />
          <div class="spacer"></div>
          <button class="btn btn-sm" :disabled="!alertList.length" @click="ackAllToday">全部确认今日</button>
        </div>
        <div class="dt-wrap" style="max-height:calc(100vh - 320px)">
          <table class="dt">
            <thead><tr><th>时间</th><th>等级</th><th>股票</th><th>类型</th><th>消息</th><th>触发价</th><th>状态</th><th class="num">操作</th></tr></thead>
            <tbody>
              <tr v-if="alertsLoading"><td colspan="8"><div class="empty-state">加载告警…</div></td></tr>
              <tr v-else-if="!alertList.length"><td colspan="8"><div class="empty-state"><div class="title">暂无告警记录</div><div>{{ filters.date ? '该日期无告警' : '交易时段破止损/支撑、触压力、涨跌停与阈值异动将在这里告警' }}</div></div></td></tr>
              <tr v-for="a in alertList" :key="a.id" :class="rowRiskClass(a)">
                <td class="mono">{{ fmtDateTime(a.ts) }}</td>
                <td><span class="badge" :class="badgeTone(a)"><span class="b-dot"></span>{{ alertLevelLabel(a.level) }}</span></td>
                <td><router-link :to="`/stock/${a.code}`" class="mono">{{ a.code }}</router-link> <span class="muted">{{ a.name }}</span></td>
                <td><span class="badge" :class="a.category === 'observe' ? 'observe' : ''">{{ alertKindLabel(a.kind) }}</span></td>
                <td style="white-space:normal;min-width:260px">{{ a.message }}<span v-if="a.startup" class="tertiary"> （启动补发）</span></td>
                <td class="num mono">{{ fmtPriceFor(a.payload?.price ?? a.payload?.priceAt, a.code) }}</td>
                <td><span v-if="a.acked" class="badge success">已确认</span><span v-else-if="a.snoozedUntil && a.snoozedUntil > Date.now()" class="badge">静默中</span><span v-else class="badge warn">未确认</span></td>
                <td class="num">
                  <button v-if="!a.acked" class="btn btn-xs" @click="ack(a)">确认</button>
                  <button class="btn btn-xs btn-ghost" :title="'静默 30 分钟'" @click="snooze(a)">静默</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>

    <!-- 每日复盘 -->
    <template v-else-if="tab === 'review'">
      <div class="panel" style="margin-bottom:10px">
        <div class="panel-head" style="flex-wrap:wrap;gap:8px">
          <span class="panel-title">复盘统计</span>
          <select v-model.number="sinceDays" class="select" style="height:28px" @change="loadReview"><option :value="30">近 30 天</option><option :value="90">近 90 天</option><option :value="180">近 180 天</option></select>
          <label class="field-label">方向样本门槛 n≥ <input v-model.number="minN" type="number" min="1" class="input mono" style="width:56px;height:28px" @change="loadReview" /></label>
          <div class="spacer"></div>
          <button class="btn btn-sm" @click="runDaily(false)" :disabled="dailyRunning">{{ dailyRunning ? '生成中…' : '生成今日快照/复盘' }}</button>
          <button class="btn btn-sm" @click="runDaily(true)" :disabled="dailyRunning" title="盘中强制生成可能包含未收盘 K 线">强制盘中生成</button>
        </div>
        <div class="panel-body">
          <div v-if="reviewLoading" class="empty-state">加载复盘统计…</div>
          <div v-else-if="reviewError" class="error-banner" style="margin:0">{{ reviewError }}</div>
          <template v-else-if="review">
            <div v-if="review.source === 'replay'" class="warn-banner">实盘方向样本不足 n≥{{ review.minN }}，以下使用历史回放样本（{{ review.replaySamples }} 条，source=replay），仅作冷启动参考，不等于实盘结果。</div>
            <div class="kpi-row">
              <div class="kpi-card"><div class="kpi-label">数据来源</div><div class="kpi-value" style="font-size:16px">{{ review.source === 'replay' ? '历史回放' : '实盘快照' }}</div><div class="kpi-sub">实盘样本 {{ review.liveCount }} 条</div></div>
              <div class="kpi-card"><div class="kpi-label">方向样本 (3日)</div><div class="kpi-value">{{ review.stats?.overall?.nDir3 ?? 0 }}</div><div class="kpi-sub">命中率分母</div></div>
              <div class="kpi-card"><div class="kpi-label">3 日命中率</div><div class="kpi-value">{{ hitText(review.stats?.overall?.hitRate3, review.stats?.overall?.nDir3) }}</div><div class="kpi-sub">看多/看空方向命中</div></div>
              <div class="kpi-card"><div class="kpi-label">5 日命中率</div><div class="kpi-value">{{ hitText(review.stats?.overall?.hitRate5, review.stats?.overall?.nDir5) }}</div><div class="kpi-sub">平均收益 {{ review.stats?.overall?.avgRet3 != null ? fmtPct(review.stats.overall.avgRet3 * 100) : '—' }}</div></div>
            </div>
            <div class="row" style="margin-bottom:8px">
              <button class="btn btn-sm" @click="loadReview" :disabled="dailyRunning"><RefreshCw :size="13" />刷新</button>
              <span v-if="dailyMsg" class="muted">{{ dailyMsg }}</span>
            </div>

            <div class="section-title">特征命中率（nDir ≥ {{ review.minN }} 才显示命中率）</div>
            <div class="dt-wrap" style="max-height:300px">
              <table class="dt">
                <thead><tr><th>特征桶</th><th>取值</th><th class="num">n3</th><th class="num">方向样本</th><th class="num">3日命中</th><th class="num">5日命中</th><th>3日分布</th></tr></thead>
                <tbody>
                  <tr v-if="!bucketRows.length"><td colspan="7"><div class="empty-state">样本不足，暂无命中率统计</div></td></tr>
                  <tr v-for="r in bucketRows" :key="r.key + ':' + r.value">
                    <td>{{ r.bucketLabel }}</td><td>{{ r.value }}</td><td class="num mono">{{ r.n3 }}</td><td class="num mono">{{ r.nDir3 }}</td>
                    <td class="num mono">{{ r.hit3 }}</td><td class="num mono">{{ r.hit5 }}</td>
                    <td class="num"><div class="progress" style="width:70px;display:inline-block"><i :style="{ width: r.rate3 != null ? r.rate3 * 100 + '%' : '0%' }"></i></div></td>
                  </tr>
                </tbody>
              </table>
            </div>

            <template v-if="crossRows.length">
              <div class="section-title">环境 × 信号 3 日</div>
              <table class="dt">
                <thead><tr><th>大盘环境</th><th class="num">看多 3日命中</th><th class="num">看多均收益</th><th class="num">看空 3日命中</th><th class="num">看空均收益</th></tr></thead>
                <tbody>
                  <tr v-for="c in crossRows" :key="c.mood">
                    <td>{{ c.mood }}</td><td class="num mono">{{ c.bull3 }}</td><td class="num mono" :class="tone(c.bullRet)">{{ c.bullRet }}</td>
                    <td class="num mono">{{ c.bear3 }}</td><td class="num mono" :class="tone(c.bearRet)">{{ c.bearRet }}</td>
                  </tr>
                </tbody>
              </table>
            </template>

            <div class="section-title">每日快照</div>
            <div class="dt-wrap" style="max-height:280px">
              <table class="dt">
                <thead><tr><th>日期</th><th>代码</th><th>名称</th><th class="num">收盘</th><th class="num">评分</th><th>信号</th><th>分级</th><th class="num">3日</th><th class="num">5日</th></tr></thead>
                <tbody>
                  <tr v-if="!review.snapshots?.length"><td colspan="9"><div class="empty-state">暂无快照，收盘后点击「生成今日快照/复盘」</div></td></tr>
                  <tr v-for="s in review.snapshots || []" :key="s.date + s.code">
                    <td class="mono">{{ s.date }}</td><td class="mono"><router-link :to="`/stock/${s.code}`">{{ s.code }}</router-link></td><td>{{ s.name }}</td>
                    <td class="num mono">{{ fmtPriceFor(s.close, s.code) }}</td><td class="num mono">{{ s.score ?? '—' }}</td>
                    <td><span class="badge">{{ s.signal }}</span></td><td class="badge" :class="gradeBadge(s.signalGrade)">{{ s.signalLabel || '—' }}</td>
                    <td class="num mono" :class="tone(s.outcome?.[3]?.ret)">{{ s.outcome?.[3] ? fmtPct(s.outcome[3].ret * 100) : '—' }}</td>
                    <td class="num mono" :class="tone(s.outcome?.[5]?.ret)">{{ s.outcome?.[5] ? fmtPct(s.outcome[5].ret * 100) : '—' }}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div class="section-title">池建议（只建议不自动执行）</div>
            <table class="dt" v-if="review.suggestions?.length">
              <thead><tr><th>代码</th><th>动作</th><th>强度</th><th>理由</th><th class="num">操作</th></tr></thead>
              <tbody>
                <tr v-for="s in review.suggestions" :key="s.id">
                  <td class="mono">{{ s.code }}</td>
                  <td><span class="badge" :class="s.action === 'add' ? 'up' : s.action === 'remove' ? 'down' : 'warn'">{{ s.action === 'add' ? '加入' : s.action === 'remove' ? '剔除' : '减仓观望' }}</span></td>
                  <td>{{ s.strength }}</td><td style="white-space:normal">{{ s.reason }}</td>
                  <td class="num">
                    <span v-if="s.applied" class="badge success">已应用</span>
                    <button v-else class="btn btn-xs" @click="askApply(s)">应用</button>
                  </td>
                </tr>
              </tbody>
            </table>
            <div v-else class="muted" style="padding:8px 0">暂无池建议</div>
          </template>
        </div>
      </div>
    </template>

    <!-- 规则与经验 -->
    <template v-else-if="tab === 'rules'">
      <div class="grid-2" style="align-items:start">
        <div class="panel">
          <div class="panel-head"><span class="panel-title">自动规则</span><span class="badge">{{ rules.length }}</span><span class="page-desc">由统计自动生成，同 key 每日刷新，默认只读</span></div>
          <div class="panel-body stack">
            <div v-if="!rules.length" class="empty-state">暂无规则。需要足够样本后由复盘统计生成。</div>
            <div v-for="r in rules" :key="r.id" class="rule-card">
              <div class="row" style="gap:6px"><span class="badge" :class="r.meta?.strength === 'positive' ? 'up' : r.meta?.strength === 'negative' ? 'down' : ''">{{ r.meta?.strength === 'positive' ? '有效' : r.meta?.strength === 'negative' ? '无效' : '提示' }}</span><span class="mono tertiary" style="font-size:11px">{{ r.meta?.date || '' }}</span></div>
              <div style="margin-top:4px">{{ r.text }}</div>
            </div>
          </div>
        </div>
        <div class="panel">
          <div class="panel-head"><span class="panel-title">经验教训</span><span class="badge">{{ lessons.length }}</span></div>
          <div class="panel-body stack">
            <div class="row" style="gap:6px;flex-wrap:wrap">
              <input v-model="lessonText" class="input grow" placeholder="例如：完整共振才是买点，破止损先走再研究" @keydown.enter="addLesson" />
              <input v-model="lessonCode" class="input mono" style="width:90px" placeholder="代码(可选)" />
              <select v-model="lessonCategory" class="select" style="width:90px"><option>经验</option><option>策略</option><option>纪律</option><option>教训</option></select>
              <button class="btn btn-primary" :disabled="!lessonText.trim()" @click="addLesson">记一条</button>
            </div>
            <div v-if="lessonError" class="field-error">{{ lessonError }}</div>
            <div v-if="!lessons.length" class="empty-state">暂无经验记录</div>
            <div v-for="l in lessons" :key="l.id" class="lesson-item">
              <div class="row justify-between">
                <div class="row" style="gap:6px"><span class="badge">{{ l.category }}</span><span v-if="l.code" class="mono muted">{{ l.code }}</span><span class="tertiary" style="font-size:11px">{{ l.createdAt?.slice(0, 10) }}</span></div>
                <button class="btn btn-xs btn-ghost" title="删除" @click="removeLesson(l.id)"><Trash2 :size="12" /></button>
              </div>
              <div style="margin-top:4px">{{ l.text }}</div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- 历史回放 -->
    <template v-else-if="tab === 'replay'">
      <div class="panel">
        <div class="panel-head"><span class="panel-title">历史回放（生成冷启动学习样本，不污染实盘快照）</span></div>
        <div class="panel-body stack">
          <div class="form-grid">
            <div class="field"><label class="field-label">代码（逗号分隔，留空=自选∪持仓）</label><input v-model="replayForm.codes" class="input mono" placeholder="600519,000001" /></div>
            <div class="field"><label class="field-label">回看根数</label><input v-model.number="replayForm.count" class="input mono" type="number" min="120" max="500" /></div>
            <div class="field"><label class="field-label">步长（每 N 根演一次）</label><input v-model.number="replayForm.step" class="input mono" type="number" min="1" max="20" /></div>
            <div class="field"><label class="field-label">起始预热根数</label><input v-model.number="replayForm.lookback" class="input mono" type="number" min="30" max="120" /></div>
          </div>
          <div class="row">
            <button class="btn btn-primary" :disabled="replayRunning" @click="runReplay">{{ replayRunning ? '回放计算中…' : '运行回放' }}</button>
            <span class="muted">回放样本仅用于复盘冷启动参考，写入 origin=replay 命名空间。</span>
          </div>
          <div v-if="replayResult" class="panel" style="padding:10px">
            <div class="row wrap" style="gap:8px">
              <span class="badge success">生成 {{ replayResult.generated }} 条样本</span>
              <span class="badge">成功 {{ replayResult.codes.length }} 只</span>
              <span v-if="replayResult.errors?.length" class="badge warn">失败 {{ replayResult.errors.length }} 只</span>
            </div>
            <div v-if="replayResult.errors?.length" class="col" style="margin-top:8px;gap:2px">
              <div v-for="e in replayResult.errors" :key="e.code" class="muted"><span class="mono">{{ e.code }}</span>：{{ e.error }}</div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- 报告导出 -->
    <template v-else-if="tab === 'export'">
      <div class="grid-2" style="align-items:start">
        <div class="panel">
          <div class="panel-head"><span class="panel-title">生成报告（本地数据，不联网）</span></div>
          <div class="panel-body stack">
            <div class="form-grid">
              <div class="field"><label class="field-label">报告类型</label>
                <select v-model="exportForm.type" class="select"><option value="daily">每日快照与复盘</option><option value="review">复盘统计</option><option value="portfolio">持仓报告</option><option value="risk">组合风险</option><option value="backtest">回测报告</option></select>
              </div>
              <div class="field"><label class="field-label">格式</label>
                <select v-model="exportForm.format" class="select"><option value="md">Markdown</option><option value="html">HTML</option><option value="json">JSON</option></select>
              </div>
              <div class="field" v-if="exportForm.type === 'daily' || exportForm.type === 'review'"><label class="field-label">统计天数</label><input v-model.number="exportForm.sinceDays" class="input mono" type="number" /></div>
              <div class="field" v-if="exportForm.type === 'backtest'"><label class="field-label">股票代码</label><input v-model="exportForm.code" class="input mono" placeholder="600519" /></div>
              <div class="field" v-if="exportForm.type === 'backtest'"><label class="field-label">策略</label><select v-model="exportForm.strategy" class="select"><option value="ma-cross">ma-cross</option><option value="rsi">rsi</option><option value="macd">macd</option><option value="score">score</option><option value="resonance">resonance</option><option value="buy-hold">buy-hold</option></select></div>
            </div>
            <div class="row"><button class="btn btn-primary" :disabled="exporting" @click="runExport">{{ exporting ? '生成中…' : '生成报告' }}</button><span v-if="exportMsg" class="muted">{{ exportMsg }}</span></div>
            <div v-if="exportError" class="error-banner" style="margin:0">{{ exportError }}</div>
            <pre v-if="exportContent" class="export-preview">{{ exportContent }}</pre>
          </div>
        </div>
        <div class="panel">
          <div class="panel-head"><span class="panel-title">历史导出文件</span><div class="spacer"></div><button class="btn btn-xs" @click="loadFiles">刷新</button></div>
          <div class="panel-body">
            <div v-if="!files.length" class="empty-state">暂无导出文件</div>
            <div v-for="f in files" :key="f.name" class="file-row">
              <span class="mono">{{ f.name }}</span><span class="tertiary">{{ (f.size / 1024).toFixed(1) }} KB</span>
              <div class="spacer"></div>
              <button class="btn btn-xs" @click="downloadFile(f.name)">下载</button>
            </div>
          </div>
        </div>
      </div>
    </template>

    <Modal v-model="confirmApplyOpen" title="确认应用池建议" :width="420">
      <template v-if="applyTarget">
        <div>确定执行以下建议？</div>
        <div class="panel" style="padding:10px;margin-top:8px">
          <div class="row" style="gap:8px"><span class="badge" :class="applyTarget.action === 'add' ? 'up' : applyTarget.action === 'remove' ? 'down' : 'warn'">{{ applyTarget.action === 'add' ? '加入自选' : applyTarget.action === 'remove' ? '从自选移除' : '减仓观望' }}</span><span class="mono">{{ applyTarget.code }}</span></div>
          <div class="muted" style="margin-top:6px">{{ applyTarget.reason }}</div>
        </div>
        <div class="muted" style="margin-top:8px;font-size:12px">只影响自选池/建议状态，不会自动下单。</div>
      </template>
      <template #footer>
        <button class="btn" @click="confirmApplyOpen = false">取消</button>
        <button class="btn btn-primary" @click="confirmApply">确认应用</button>
      </template>
    </Modal>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue';
import { RefreshCw, Trash2 } from 'lucide-vue-next';
import Modal from '@/components/Modal.vue';
import { api, downloadReport } from '@/api/rest';
import { useAppStore } from '@/stores/app';
import { useQuotesStore } from '@/stores/quotes';
import {
  fmtDateTime, fmtPrice, fmtPriceFor, fmtPct, fmtNum, tone, alertLevelLabel, alertKindLabel,
  SIGNAL_GRADE_TONE, bjToday,
} from '@/composables/useFormat';

const app = useAppStore();
const quotes = useQuotesStore();
const route = (window.location.hash || '');
const tab = ref(new URLSearchParams(window.location.search).get('view') || 'alerts');
const tabItems = [
  { key: 'alerts', label: '实时告警' }, { key: 'review', label: '每日复盘' },
  { key: 'rules', label: '规则与经验' }, { key: 'replay', label: '历史回放' }, { key: 'export', label: '报告导出' },
];

// ── alerts ──
const filters = ref({ date: bjToday(), category: '', level: '', acked: '', code: '' });
const categoryChips = [{ key: '', label: '全部' }, { key: 'risk', label: '硬风控' }, { key: 'observe', label: '观察' }];
const alertList = ref<any[]>([]);
const alertsLoading = ref(false);
const summary = ref<any>(null);

function badgeTone(a: any) {
  if (a.category === 'observe') return 'observe';
  return a.level === 'critical' ? 'critical' : a.level === 'warn' ? 'warn' : 'info';
}
function rowRiskClass(a: any) {
  if (a.category === 'observe') return '';
  return a.level === 'critical' ? 'risk-critical' : a.level === 'warn' ? 'risk-warn' : '';
}
async function loadAlerts() {
  const showLoading = alertList.value.length === 0;
  if (showLoading) alertsLoading.value = true;
  try {
    const params: any = { limit: 500 };
    if (filters.value.date) params.date = filters.value.date;
    if (filters.value.category) params.category = filters.value.category;
    if (filters.value.level) params.level = filters.value.level;
    if (filters.value.acked !== '') params.acked = filters.value.acked;
    if (filters.value.code.trim()) params.code = filters.value.code.trim();
    const r = await api.get('/alerts', params);
    alertList.value = r.items || [];
    summary.value = r.summary || null;
    if (!filters.value.date && filters.value.category !== 'observe') {
      // 无日期筛选时合并实时 store 告警
      const merged = new Map<string, any>();
      for (const a of [...alertList.value, ...quotes.alerts]) merged.set(a.id, a);
      alertList.value = [...merged.values()].sort((a, b) => b.ts - a.ts).slice(0, 500);
    }
  } catch (e: any) {
    if (showLoading) app.toast({ level: 'warn', title: '加载告警失败', message: e.message });
  } finally { if (showLoading) alertsLoading.value = false; }
}
async function ack(a: any) {
  try {
    const rec = await api.post(`/alerts/${encodeURIComponent(a.id)}/ack`);
    a.acked = true; a.ackedAt = rec?.ackedAt;
    quotes.applyAckEvent({ id: a.id, acked: true });
    app.dismissAlertToast(a.id);
    const r = await api.get('/alerts/summary', { date: filters.value.date || undefined });
    summary.value = r;
  } catch (e: any) { app.toast({ level: 'warn', title: '确认失败', message: e.message }); }
}
async function snooze(a: any) {
  try {
    const rec = await api.post(`/alerts/${encodeURIComponent(a.id)}/snooze`, { minutes: 30 });
    a.snoozedUntil = rec?.snoozedUntil;
    app.toast({ level: 'success', title: `已静默 30 分钟 ${a.code}` });
  } catch (e: any) { app.toast({ level: 'warn', title: '静默失败', message: e.message }); }
}
async function ackAllToday() {
  if (!window.confirm(`确认今日（${bjToday()}）全部未确认告警？`)) return;
  try {
    const r = await api.post('/alerts/ack-all', { date: bjToday() });
    app.toast({ level: 'success', title: `已确认 ${r.count} 条告警` });
    await loadAlerts();
  } catch (e: any) { app.toast({ level: 'warn', title: '批量确认失败', message: e.message }); }
}

// ── review ──
const sinceDays = ref(90);
const minN = ref(5);
const review = ref<any>(null);
const reviewLoading = ref(false);
const reviewError = ref('');
const dailyRunning = ref(false);
const dailyMsg = ref('');
async function loadReview() {
  reviewLoading.value = true; reviewError.value = '';
  try { review.value = await api.get('/daily/review', { since: sinceDays.value, minN: minN.value }); }
  catch (e: any) { reviewError.value = e.message || '加载失败'; }
  finally { reviewLoading.value = false; }
}
async function runDaily(force: boolean) {
  dailyRunning.value = true; dailyMsg.value = '';
  try {
    const r = await api.post('/daily/run', { force, refresh: force });
    dailyMsg.value = `已生成 ${r.date} 快照 ${r.stocks?.length || 0} 只，回填 ${r.filled || 0} 条 outcome${r.warnings?.length ? `，${r.warnings.length} 个警告` : ''}`;
    app.toast({ level: 'success', title: '每日快照生成完成', message: dailyMsg.value });
    await loadReview();
  } catch (e: any) {
    dailyMsg.value = e.message;
    app.toast({ level: 'warn', title: '生成失败', message: e.message });
  } finally { dailyRunning.value = false; }
}
const bucketRows = computed(() => {
  const rows: any[] = [];
  const stats = review.value?.stats;
  if (!stats) return rows;
  const labels: Record<string, string> = {};
  for (const b of review.value.bucketLabels || []) labels[b.key] = b.label;
  for (const [key, bucket] of Object.entries(stats.buckets || {})) {
    for (const [value, agg] of Object.entries(bucket as any)) {
      const a: any = agg;
      if (!a || !a.n3) continue;
      rows.push({
        key, value, bucketLabel: labels[key] || key, n3: a.n3, nDir3: a.nDir3 || 0,
        hit3: hitText(a.hitRate3, a.nDir3), hit5: hitText(a.hitRate5, a.nDir5), rate3: a.hitRate3,
      });
    }
  }
  return rows;
});
const crossRows = computed(() => {
  const cross = review.value?.stats?.cross || {};
  const moods = [...new Set(Object.keys(cross).map(k => k.split('|')[0]))].sort();
  return moods.map(m => {
    const bull = cross[`${m}|看多`]; const bear = cross[`${m}|看空`];
    return {
      mood: m,
      bull3: bull ? hitText(bull.hitRate3, bull.nDir3) : '—',
      bullRet: bull && bull.avgRet3 != null ? bull.avgRet3 * 100 : null,
      bear3: bear ? hitText(bear.hitRate3, bear.nDir3) : '—',
      bearRet: bear && bear.avgRet3 != null ? bear.avgRet3 * 100 : null,
    };
  });
});
function hitText(rate: any, n: any) {
  if (n == null || n < 1) return '—';
  if (rate == null) return `样本不足(${n})`;
  return `${Math.round(rate * 100)}%(${n})`;
}
function gradeBadge(g: any) {
  const t = SIGNAL_GRADE_TONE[g];
  return t === 'up' ? 'up' : t === 'down' ? 'down' : t === 'warn' ? 'warn' : '';
}
const confirmApplyOpen = ref(false);
const applyTarget = ref<any>(null);
function askApply(s: any) { applyTarget.value = s; confirmApplyOpen.value = true; }
async function confirmApply() {
  if (!applyTarget.value) return;
  try {
    const r = await api.post(`/daily/suggestions/${encodeURIComponent(applyTarget.value.id)}/apply`, { yes: true });
    app.toast({ level: r.applied ? 'success' : 'info', title: r.message || (r.applied ? '已应用' : '未执行') });
    confirmApplyOpen.value = false;
    await loadReview();
    quotes.reload();
  } catch (e: any) { app.toast({ level: 'warn', title: '应用失败', message: e.message }); }
}

// ── rules/lessons ──
const lessons = ref<any[]>([]);
const rules = computed(() => lessons.value.filter(l => l.category === '规则'));
const lessonText = ref(''); const lessonCode = ref(''); const lessonCategory = ref('经验'); const lessonError = ref('');
async function loadLessons() {
  try { lessons.value = await api.get('/daily/lessons'); } catch (e) { /* ignore */ }
}
async function addLesson() {
  lessonError.value = '';
  if (!lessonText.value.trim()) return;
  try {
    await api.post('/daily/lessons', { text: lessonText.value.trim(), code: lessonCode.value.trim() || undefined, category: lessonCategory.value });
    lessonText.value = ''; lessonCode.value = '';
    await loadLessons();
  } catch (e: any) { lessonError.value = e.message; }
}
async function removeLesson(id: string) {
  if (!window.confirm('删除这条经验记录？')) return;
  try { await api.del(`/daily/lessons/${id}`); await loadLessons(); }
  catch (e: any) { app.toast({ level: 'warn', title: '删除失败', message: e.message }); }
}

// ── replay ──
const replayForm = ref({ codes: '', count: 250, step: 3, lookback: 60 });
const replayRunning = ref(false); const replayResult = ref<any>(null);
async function runReplay() {
  replayRunning.value = true;
  try {
    replayResult.value = await api.post('/daily/replay', {
      codes: replayForm.value.codes.trim() || undefined,
      count: replayForm.value.count, step: replayForm.value.step, lookback: replayForm.value.lookback,
    });
    app.toast({ level: 'success', title: `回放完成：生成 ${replayResult.value.generated} 条样本` });
  } catch (e: any) { app.toast({ level: 'warn', title: '回放失败', message: e.message }); }
  finally { replayRunning.value = false; }
}

// ── export ──
const exportForm = ref({ type: 'daily', format: 'md', sinceDays: 90, code: '', strategy: 'ma-cross' });
const exporting = ref(false); const exportMsg = ref(''); const exportError = ref(''); const exportContent = ref('');
const files = ref<any[]>([]);
async function loadFiles() { try { files.value = await api.get('/reports/files'); } catch (e) { files.value = []; } }
async function runExport() {
  exporting.value = true; exportError.value = ''; exportMsg.value = ''; exportContent.value = '';
  try {
    const params: any = {};
    if (exportForm.value.type === 'daily' || exportForm.value.type === 'review') { params.sinceDays = exportForm.value.sinceDays; }
    if (exportForm.value.type === 'backtest') { params.code = exportForm.value.code; params.strategy = exportForm.value.strategy; }
    const r = await api.post('/reports/export', { type: exportForm.value.type, format: exportForm.value.format, params, save: true });
    exportContent.value = r.content || '';
    exportMsg.value = `已生成 ${r.filename}（${(r.size / 1024).toFixed(1)} KB）`;
    await loadFiles();
  } catch (e: any) { exportError.value = e.message; }
  finally { exporting.value = false; }
}
async function downloadFile(name: string) {
  try {
    const blob = await downloadReport(name);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } catch (e: any) { app.toast({ level: 'warn', title: '下载失败', message: e.message }); }
}

function switchTab(t: string) {
  tab.value = t;
  window.history.replaceState({}, '', `/alerts?view=${t}`);
  if (t === 'alerts') loadAlerts();
  else if (t === 'review') loadReview();
  else if (t === 'rules') loadLessons();
  else if (t === 'export') loadFiles();
}
function refreshCurrent() {
  if (tab.value === 'alerts') loadAlerts();
  else if (tab.value === 'review') loadReview();
  else if (tab.value === 'rules') loadLessons();
  else if (tab.value === 'export') loadFiles();
}
let liveTimer: number | null = null;
watch(() => quotes.alerts.length, () => {
  if (tab.value !== 'alerts') return;
  if (liveTimer) return;
  liveTimer = window.setTimeout(() => {
    liveTimer = null;
    if (tab.value === 'alerts' && (!filters.value.date || filters.value.date === bjToday())) loadAlerts();
  }, 800);
});
onMounted(() => { switchTab(tab.value); });
onBeforeUnmount(() => { if (liveTimer) clearTimeout(liveTimer); });
</script>

<style scoped>
.rule-card { background: var(--bg-inset); border: 1px solid var(--border-subtle); border-radius: var(--radius-panel); padding: 8px 10px; font-size: 12.5px; }
.lesson-item { padding: 8px 0; border-bottom: 1px solid var(--border-subtle); font-size: 12.5px; }
.lesson-item:last-child { border-bottom: none; }
.export-preview { background: var(--bg-inset); border: 1px solid var(--border-subtle); border-radius: var(--radius-panel); padding: 10px; max-height: 380px; overflow: auto; font-family: var(--font-mono); font-size: 11.5px; white-space: pre-wrap; word-break: break-word; margin: 0; }
.file-row { display: flex; align-items: center; gap: 10px; padding: 6px 0; border-bottom: 1px solid var(--border-subtle); font-size: 12px; }
.file-row:last-child { border-bottom: none; }
</style>
