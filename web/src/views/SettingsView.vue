<template>
  <div class="page">
    <div class="page-head">
      <h1 class="page-title">设置与系统</h1>
      <span class="page-desc">运行时设置即时生效；端口/监听地址/Token 需编辑 config.json 并重启</span>
    </div>
    <div class="settings-layout">
      <nav class="panel settings-nav">
        <button v-for="s in sections" :key="s.key" class="nav-item" :class="{ active: section === s.key }" @click="section = s.key">
          <component :is="s.icon" :size="15" /><span class="nav-label">{{ s.label }}</span>
        </button>
      </nav>

      <div class="stack">
        <!-- 监控与告警 -->
        <template v-if="section === 'monitor'">
          <div class="panel">
            <div class="panel-head"><span class="panel-title">轮询与硬风控阈值</span></div>
            <div class="panel-body stack">
              <div class="form-grid">
                <div class="field">
                  <label class="field-label">轮询间隔（2000–30000 ms）</label>
                  <div class="row"><input v-model.number="rt.pollIntervalMs" type="range" min="2000" max="30000" step="1000" class="grow" /><input v-model.number="rt.pollIntervalMs" class="input mono" style="width:86px" type="number" /></div>
                </div>
                <div class="field"><label class="field-label">追高红线 %</label><input v-model.number="rt.alertRules.chasePct" class="input mono" type="number" step="0.5" /></div>
                <div class="field"><label class="field-label">急跌阈值 %</label><input v-model.number="rt.alertRules.dropPct" class="input mono" type="number" step="0.5" /></div>
                <div class="field"><label class="field-label">放量异动量比</label><input v-model.number="rt.alertRules.volRatio" class="input mono" type="number" step="0.1" /></div>
                <div class="field"><label class="field-label">告警冷却（秒）</label><input v-model.number="rt.alertRules.cooldownSec" class="input mono" type="number" /></div>
              </div>
              <div class="divider"></div>
              <label class="checkbox"><input v-model="rt.observeEnabled" type="checkbox" /><span><b>启用盘中观察信号</b>（低优先级提示，不冒充买卖指令）</span></label>
              <div class="form-grid">
                <div class="field"><label class="field-label">5分钟急拉阈值 %</label><input v-model.number="rt.observeRules.fastRisePct5m" class="input mono" type="number" step="0.1" /></div>
                <div class="field"><label class="field-label">5分钟急跌阈值 %</label><input v-model.number="rt.observeRules.fastDropPct5m" class="input mono" type="number" step="0.1" /></div>
                <div class="field"><label class="field-label">强于大盘阈值 %</label><input v-model.number="rt.observeRules.rsStrongPct" class="input mono" type="number" step="0.1" /></div>
                <div class="field"><label class="field-label">弱于大盘阈值 %</label><input v-model.number="rt.observeRules.rsWeakPct" class="input mono" type="number" step="0.1" /></div>
                <div class="field"><label class="field-label">VWAP 穿越带宽 %</label><input v-model.number="rt.observeRules.vwapBandPct" class="input mono" type="number" step="0.05" /></div>
                <div class="field"><label class="field-label">日内新高量比门槛</label><input v-model.number="rt.observeRules.dayHighVolRatio" class="input mono" type="number" step="0.1" /></div>
                <div class="field"><label class="field-label">观察信号冷却（秒）</label><input v-model.number="rt.observeRules.cooldownSec" class="input mono" type="number" /></div>
              </div>
              <div class="divider"></div>
              <div class="row" style="gap:16px">
                <label class="checkbox"><input v-model="notify.sound" type="checkbox" /><span>硬风控告警提示音</span></label>
                <label class="checkbox"><input v-model="notify.browserNotification" type="checkbox" @change="onNotifyToggle" /><span>浏览器系统通知（页面打开时）</span></label>
              </div>
              <div class="row"><button class="btn btn-primary" :disabled="saving" @click="saveMonitor">{{ saving ? '保存中…' : '保存监控设置' }}</button><span v-if="msg" class="muted">{{ msg }}</span><span v-if="err" class="field-error">{{ err }}</span></div>
            </div>
          </div>
        </template>

        <!-- 账户 -->
        <template v-else-if="section === 'account'">
          <div class="panel">
            <div class="panel-head"><span class="panel-title">账户与风控基准</span></div>
            <div class="panel-body stack">
              <div class="form-grid">
                <div class="field"><label class="field-label">账户总资金（元）</label><input v-model.number="acct.capital" class="input mono" type="number" min="0" step="1000" /></div>
                <div class="field"><label class="field-label">默认单笔风险额（元）</label><input v-model.number="acct.riskPerTrade" class="input mono" type="number" min="1" step="100" /></div>
              </div>
              <div class="muted" style="font-size:12px">用于持仓仓位占比（单票 ≤20% 铁律）、单笔风险（≤2%）与仓位计算器默认风险额。</div>
              <div class="row"><button class="btn btn-primary" :disabled="saving" @click="saveAccount">保存账户设置</button><span v-if="msg" class="muted">{{ msg }}</span><span v-if="err" class="field-error">{{ err }}</span></div>
            </div>
          </div>
        </template>

        <!-- 外观 -->
        <template v-else-if="section === 'appearance'">
          <div class="panel">
            <div class="panel-head"><span class="panel-title">外观与显示</span></div>
            <div class="panel-body stack">
              <div class="form-grid">
                <div class="field"><label class="field-label">主题</label><select v-model="display.theme" class="select"><option value="dark">深色（默认）</option><option value="light">浅色</option><option value="system">跟随系统</option></select></div>
                <div class="field"><label class="field-label">涨跌配色</label><select v-model="display.colorScheme" class="select"><option value="cn">红涨绿跌（A股默认）</option><option value="intl">绿涨红跌</option><option value="colorblind">色觉友好（蓝涨橙跌）</option></select></div>
                <div class="field"><label class="field-label">表格密度</label><select v-model="display.density" class="select"><option value="compact">紧凑</option><option value="comfortable">舒适</option></select></div>
              </div>
              <div class="row"><button class="btn btn-primary" :disabled="saving" @click="saveDisplay">保存并应用</button><span v-if="msg" class="muted">{{ msg }}</span><span v-if="err" class="field-error">{{ err }}</span></div>
              <div class="divider"></div>
              <div class="muted" style="font-size:12px">预览：<span class="up">+2.35%</span> · <span class="down">-1.28%</span> · <span class="flat">0.00%</span> · 数字等宽对齐 <span class="mono">1,234.56</span></div>
            </div>
          </div>
        </template>

        <!-- 数据与存储 -->
        <template v-else-if="section === 'data'">
          <div class="panel">
            <div class="panel-head"><span class="panel-title">数据与存储</span><div class="spacer"></div><button class="btn btn-sm" @click="loadDataInfo">刷新信息</button></div>
            <div class="panel-body stack">
              <div v-if="dataInfo" class="table-grid">
                <div v-for="(v, k) in dataInfo" :key="k"><span class="muted">{{ k }}</span><b class="mono">{{ v }}</b></div>
              </div>
              <div class="row wrap" style="gap:8px">
                <button class="btn" @click="verifyData" :disabled="busyData">校验数据 (verify)</button>
                <button class="btn" @click="backupData" :disabled="busyData">立即备份</button>
                <button class="btn" @click="importLegacy" :disabled="busyData">导入旧版 data/ 数据</button>
              </div>
              <div v-if="dataResult" class="panel" style="padding:8px 10px;background:var(--bg-inset);font-size:12px">
                <pre style="margin:0;white-space:pre-wrap;font-family:var(--font-mono);font-size:11.5px">{{ JSON.stringify(dataResult, null, 2) }}</pre>
              </div>
              <div class="divider"></div>
              <div class="section-title">保留期（天）</div>
              <div class="form-grid">
                <div class="field"><label class="field-label">盘中 tick</label><input v-model.number="ret.ticksDays" class="input mono" type="number" min="1" max="3650" /></div>
                <div class="field"><label class="field-label">分时点</label><input v-model.number="ret.trendDays" class="input mono" type="number" min="1" max="3650" /></div>
                <div class="field"><label class="field-label">告警记录</label><input v-model.number="ret.alertsDays" class="input mono" type="number" min="1" max="3650" /></div>
                <div class="field"><label class="field-label">任务记录</label><input v-model.number="ret.jobRunsDays" class="input mono" type="number" min="1" max="3650" /></div>
                <div class="field"><label class="field-label">审计日志</label><input v-model.number="ret.auditDays" class="input mono" type="number" min="1" max="3650" /></div>
              </div>
              <div class="row"><button class="btn btn-primary" :disabled="saving" @click="saveRetention">保存保留期</button><span v-if="msg" class="muted">{{ msg }}</span><span v-if="err" class="field-error">{{ err }}</span></div>
            </div>
          </div>
        </template>

        <!-- 访问与网络 -->
        <template v-else-if="section === 'network'">
          <div class="panel">
            <div class="panel-head"><span class="panel-title">访问与网络</span></div>
            <div class="panel-body stack">
              <div class="table-grid">
                <div><span class="muted">监听地址</span><b class="mono">{{ app.status?.server?.host }}:{{ app.status?.server?.port }}</b></div>
                <div><span class="muted">Token 认证</span><b>{{ app.authRequired ? '已启用（局域网/非本机）' : '未启用（仅本机访问）' }}</b></div>
                <div><span class="muted">数据源策略</span><b>{{ app.status?.dataSource?.strategy || 'auto' }}</b></div>
                <div><span class="muted">最近来源</span><b>{{ app.status?.dataSource?.lastSource || '—' }}</b></div>
                <div><span class="muted">Bridge 状态</span><b class="row" style="gap:6px;justify-content:flex-end"><span class="dot" :class="app.bridgeOnline ? 'ok' : 'bad'"></span>{{ app.bridgeOnline ? `在线 · ${app.status?.bridge?.connections || 0} 连接` : '离线（自动降级直连）' }}</b></div>
                <div><span class="muted">最近错误</span><b style="white-space:normal;text-align:right">{{ app.status?.dataSource?.lastError || '—' }}</b></div>
              </div>
              <div class="divider"></div>
              <div class="muted" style="font-size:12px;line-height:1.7">
                默认仅监听 <span class="mono">127.0.0.1</span> 无认证。开启局域网访问：编辑 <span class="mono">config.json</span>：
                <pre style="background:var(--bg-inset);padding:8px;border-radius:4px;font-family:var(--font-mono);font-size:11.5px;margin:6px 0">"server": { "host": "0.0.0.0", "port": 19500, "lanEnabled": true, "authToken": "&lt;你的随机Token&gt;" }</pre>
                重启工作台后，浏览器首次访问输入 Token 即可；WebSocket 握手同样校验 Token。
              </div>
              <div class="muted" style="font-size:12px">Bridge Server：<span class="mono">npm run bridge</span>（端口 {{ 19429 }}，与工作台共享 config.json 的 bridge token）；浏览器需安装 scripts/tonghuashun.user.js 并打开 10jqka 页面。</div>
            </div>
          </div>
        </template>

        <!-- 调度任务 -->
        <template v-else-if="section === 'jobs'">
          <div class="panel">
            <div class="panel-head"><span class="panel-title">后台任务</span><div class="spacer"></div><button class="btn btn-sm" @click="loadJobs"><RefreshCw :size="13" />刷新</button></div>
            <div class="dt-wrap">
              <table class="dt">
                <thead><tr><th>任务</th><th>说明</th><th>状态</th><th>最近运行</th><th>下次/间隔</th><th class="num">操作</th></tr></thead>
                <tbody>
                  <tr v-for="j in jobs" :key="j.name">
                    <td class="mono">{{ j.name }}</td>
                    <td class="muted" style="white-space:normal;max-width:280px">{{ j.description }}</td>
                    <td>
                      <span v-if="j.running" class="badge info"><span class="b-dot"></span>运行中</span>
                      <span v-else-if="j.lastRun?.status === 'error'" class="badge critical">失败</span>
                      <span v-else-if="j.lastRun?.status === 'success'" class="badge success">成功</span>
                      <span v-else-if="j.lastRun?.status === 'skipped'" class="badge">跳过</span>
                      <span v-else class="badge">未运行</span>
                      <span v-if="!j.enabled" class="badge">已停用</span>
                    </td>
                    <td class="mono muted" style="font-size:11.5px">{{ j.lastRun ? fmtDateTime(j.lastRun.finishedAt || j.lastRun.startedAt) + (j.lastRun.durationMs != null ? ' · ' + j.lastRun.durationMs + 'ms' : '') : '—' }}</td>
                    <td class="muted" style="font-size:11.5px">{{ j.dailyAfter ? '每日 ' + j.dailyAfter : (j.everyMs ? '每 ' + Math.round(j.everyMs / 1000) + 's' : '—') }}<span v-if="j.nextRunInMs != null"> · 约 {{ Math.round(j.nextRunInMs / 1000) }}s 后</span></td>
                    <td class="num">
                      <button class="btn btn-xs" :disabled="j.running" @click="runJob(j)">立即运行</button>
                      <button class="btn btn-xs btn-ghost" @click="toggleJob(j)">{{ j.enabled ? '停用' : '启用' }}</button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
          <div class="panel">
            <div class="panel-head"><span class="panel-title">运行历史（最近 50 条）</span><div class="spacer"></div><button class="btn btn-sm" @click="loadRuns">刷新</button></div>
            <div class="dt-wrap" style="max-height:380px">
              <table class="dt">
                <thead><tr><th>#</th><th>任务</th><th>状态</th><th>触发</th><th>开始</th><th class="num">耗时</th><th>错误 / 信息</th></tr></thead>
                <tbody>
                  <tr v-if="!runs.length"><td colspan="7"><div class="empty-state">暂无运行记录</div></td></tr>
                  <tr v-for="r in runs" :key="r.id">
                    <td class="mono tertiary">{{ r.id }}</td>
                    <td class="mono">{{ r.job }}</td>
                    <td><span class="badge" :class="r.status === 'success' ? 'success' : r.status === 'error' ? 'critical' : r.status === 'running' ? 'info' : ''">{{ r.status }}</span></td>
                    <td class="muted">{{ r.trigger }}</td>
                    <td class="mono muted" style="font-size:11.5px">{{ fmtDateTime(r.startedAt) }}</td>
                    <td class="num mono">{{ r.durationMs != null ? r.durationMs + 'ms' : '—' }}</td>
                    <td style="white-space:normal;max-width:320px" :class="r.error ? 'down' : 'muted'">{{ r.error || (r.meta ? shortMeta(r.meta) : '—') }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </template>

        <!-- 关于 -->
        <template v-else-if="section === 'about'">
          <div class="panel">
            <div class="panel-head"><span class="panel-title">关于 thsWorkbench</span></div>
            <div class="panel-body stack">
              <div class="table-grid">
                <div><span class="muted">版本</span><b class="mono">0.1.0</b></div>
                <div><span class="muted">基座</span><b>ths-cli（完全迁入 + 深度适配）</b></div>
                <div><span class="muted">运行时</span><b>Node.js 单进程 · node:sqlite · WebSocket</b></div>
                <div><span class="muted">前端</span><b>Vue 3 + Vite + ECharts</b></div>
              </div>
              <div class="muted" style="font-size:12px;line-height:1.7">
                本工具仅用于个人学习与研究，行情数据来自同花顺公开接口（Bridge 油猴 / Node 直连降级）。请勿用于商业用途或高频请求；对数据准确性不作任何保证。
                工作台不提供自动下单，不构成投资建议；观察信号仅为盘中量化提示，非买卖指令。
              </div>
            </div>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, watch, onMounted } from 'vue';
import { Activity, Briefcase, Sun, Database, Wifi, Clock, Info, RefreshCw } from 'lucide-vue-next';
import { api } from '@/api/rest';
import { useAppStore } from '@/stores/app';
import { fmtDateTime } from '@/composables/useFormat';

const app = useAppStore();
const sections = [
  { key: 'monitor', label: '监控与告警', icon: Activity },
  { key: 'account', label: '账户', icon: Briefcase },
  { key: 'appearance', label: '外观', icon: Sun },
  { key: 'data', label: '数据与存储', icon: Database },
  { key: 'network', label: '访问与网络', icon: Wifi },
  { key: 'jobs', label: '调度任务', icon: Clock },
  { key: 'about', label: '关于', icon: Info },
];
const section = ref(new URLSearchParams(window.location.search).get('section') || 'monitor');
const saving = ref(false); const msg = ref(''); const err = ref('');
const rt = reactive<any>({ pollIntervalMs: 5000, alertRules: {}, observeRules: {}, observeEnabled: true });
const notify = reactive({ sound: true, browserNotification: false });
const acct = reactive({ capital: 0, riskPerTrade: 5000 });
const display = reactive({ theme: 'dark', colorScheme: 'cn', density: 'compact' });
const ret = reactive({ ticksDays: 30, trendDays: 60, alertsDays: 180, jobRunsDays: 30, auditDays: 30 });
const dataInfo = ref<any>(null);
const dataResult = ref<any>(null);
const busyData = ref(false);
const jobs = ref<any[]>([]);
const runs = ref<any[]>([]);

function syncFromSettings() {
  const s = app.settings;
  if (!s) return;
  Object.assign(rt, { pollIntervalMs: s.realtime?.pollIntervalMs ?? 5000, alertRules: { ...(s.realtime?.alertRules || {}) }, observeRules: { ...(s.realtime?.observeRules || {}) }, observeEnabled: s.realtime?.observeEnabled !== false });
  Object.assign(notify, { sound: s.notification?.sound !== false, browserNotification: !!s.notification?.browserNotification });
  Object.assign(acct, { capital: s.account?.capital ?? 0, riskPerTrade: s.account?.riskPerTrade ?? 5000 });
  Object.assign(display, { theme: s.display?.theme || 'dark', colorScheme: s.display?.colorScheme || 'cn', density: s.display?.density || 'compact' });
  Object.assign(ret, s.retention || {});
}
watch(() => app.settings, syncFromSettings, { deep: true, immediate: true });

function clearMsg() { msg.value = ''; err.value = ''; }
async function savePatch(patch: any, successMsg = '已保存') {
  saving.value = true; clearMsg();
  try {
    await app.updateSettings(patch);
    msg.value = successMsg;
    app.toast({ level: 'success', title: successMsg });
  } catch (e: any) { err.value = e.message || '保存失败'; }
  finally { saving.value = false; }
}
function saveMonitor() {
  savePatch({
    realtime: {
      pollIntervalMs: Number(rt.pollIntervalMs), alertRules: { ...rt.alertRules }, observeRules: { ...rt.observeRules }, observeEnabled: !!rt.observeEnabled,
    },
    notification: { sound: !!notify.sound, browserNotification: !!notify.browserNotification },
  }, '监控设置已保存');
}
function saveAccount() { savePatch({ account: { capital: Number(acct.capital), riskPerTrade: Number(acct.riskPerTrade) } }, '账户设置已保存'); }
function saveDisplay() { savePatch({ display: { ...display } }, '外观已应用'); }
function saveRetention() { savePatch({ retention: { ...ret } }, '保留期已保存'); }

function onNotifyToggle() {
  if (!notify.browserNotification) return;
  if (!('Notification' in window)) { app.toast({ level: 'warn', title: '当前浏览器不支持系统通知' }); notify.browserNotification = false; return; }
  if (Notification.permission === 'granted') return;
  Notification.requestPermission().then(p => {
    if (p !== 'granted') { app.toast({ level: 'info', title: '未授予通知权限，将仅显示页面内提醒' }); notify.browserNotification = false; }
  });
}

async function loadDataInfo() {
  try {
    const v = await api.get('/data/verify');
    const c = v.counts || {};
    dataInfo.value = {
      自选股: c.watchlist, 持仓: c.positions, 交易流水: c.trades, 最新行情: c.quotes, 盘中tick: c.ticks,
      告警: c.alerts, K线缓存键: c.klineKeys, K线根数: c.klineBars, 量化结果: c.quantResults,
      每日快照: c.dailySnapshots, '经验/规则': c.lessons, 回测记录: c.backtests, 任务记录: c.jobRuns,
      完整性: v.integrity, 问题数: (v.issues || []).length,
    };
  } catch (e) { /* ignore */ }
}
async function verifyData() {
  busyData.value = true;
  try { dataResult.value = await api.get('/data/verify'); await loadDataInfo(); }
  catch (e: any) { dataResult.value = { error: e.message }; }
  finally { busyData.value = false; }
}
async function backupData() {
  busyData.value = true;
  try {
    const r = await api.post('/data/backup', {});
    dataResult.value = { backup: r.dest, exists: r.exists };
    app.toast({ level: 'success', title: '备份完成', message: r.dest });
  } catch (e: any) { dataResult.value = { error: e.message }; }
  finally { busyData.value = false; }
}
async function importLegacy() {
  if (!window.confirm('导入 data/ 下旧版 ths-cli 数据（state.json / ledger / realtime / daily）？已存在的项会跳过。')) return;
  busyData.value = true;
  try {
    const r = await api.post('/data/import-legacy', {});
    dataResult.value = r;
    await loadDataInfo();
    if (r && r.skipped) app.toast({ level: 'info', title: '旧数据此前已导入过（跳过）', message: '如需重新扫描可清空设置中的 legacyImportDone 标记或调用接口 force=true' });
    else app.toast({ level: 'success', title: '旧数据导入完成', message: JSON.stringify(r?.imported || {}) });
  } catch (e: any) { dataResult.value = { error: e.message }; }
  finally { busyData.value = false; }
}

async function loadJobs() {
  try { jobs.value = await api.get('/jobs'); app.jobs = jobs.value; } catch (e) { /* ignore */ }
}
async function loadRuns() {
  try { runs.value = await api.get('/jobs/runs', { limit: 50 }); } catch (e) { runs.value = []; }
}
async function runJob(j: any) {
  try {
    await api.post(`/jobs/${j.name}/run`, {});
    app.toast({ level: 'success', title: `已触发任务 ${j.name}` });
    await loadJobs();
    setTimeout(() => { loadJobs(); loadRuns(); }, 1500);
  } catch (e: any) { app.toast({ level: 'warn', title: '触发失败', message: e.message }); }
}
async function toggleJob(j: any) {
  try { await api.patch(`/jobs/${j.name}`, { enabled: !j.enabled }); await loadJobs(); }
  catch (e: any) { app.toast({ level: 'warn', title: '操作失败', message: e.message }); }
}
function shortMeta(meta: any): string {
  try {
    const s = JSON.stringify(meta);
    return s.length > 160 ? s.slice(0, 157) + '…' : s;
  } catch (e) { return '—'; }
}

watch(section, s => {
  clearMsg();
  window.history.replaceState({}, '', `/settings?section=${s}`);
  if (s === 'data') loadDataInfo();
  if (s === 'jobs') { loadJobs(); loadRuns(); }
});
onMounted(() => {
  if (section.value === 'data') loadDataInfo();
  if (section.value === 'jobs') { loadJobs(); loadRuns(); }
});
</script>

<style scoped>
.settings-layout { display: grid; grid-template-columns: 180px minmax(0, 1fr); gap: 10px; align-items: start; }
.settings-nav { display: flex; flex-direction: column; gap: 2px; padding: 6px; position: sticky; top: 10px; }
.settings-nav .nav-item { border: none; background: transparent; }
.settings-nav .nav-item.active { background: var(--accent-muted); color: var(--accent); }
.table-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 8px 12px; font-size: 12px; }
.table-grid > div { display: flex; flex-direction: column; gap: 2px; background: var(--bg-inset); border: 1px solid var(--border-subtle); border-radius: var(--radius-panel); padding: 7px 9px; }
.table-grid b { font-weight: 500; }
@media (max-width: 767px) {
  .settings-layout { grid-template-columns: 1fr; }
  .settings-nav { flex-direction: row; overflow-x: auto; position: static; }
}
</style>
