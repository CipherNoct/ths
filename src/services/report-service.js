// src/services/report-service.js — 报告导出（MD / HTML / JSON，本地数据不联网）
const fs = require('fs');
const path = require('path');
const { resolvePath } = require('../config');
const { toBeijingClock } = require('../core/trading-hours');
const { priceDigits } = require('../core/quote-format');

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function pct(v, d = 2) {
  if (v == null || !Number.isFinite(Number(v))) return '—';
  const n = Number(v);
  return `${n >= 0 ? '+' : ''}${n.toFixed(d)}%`;
}
function num(v, d = 2) { return v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(d); }
function numP(v, code) { return v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(priceDigits(code)); }
function money(v) {
  if (v == null || !Number.isFinite(Number(v))) return '—';
  const n = Number(v);
  if (Math.abs(n) >= 1e8) return `${(n / 1e8).toFixed(2)}亿`;
  if (Math.abs(n) >= 1e4) return `${(n / 1e4).toFixed(2)}万`;
  return n.toFixed(2);
}

const CSS = `
:root{color-scheme:dark}
body{margin:0;background:#0a0c0f;color:#e9eef4;font:13px/1.6 "PingFang SC","Noto Sans SC","Microsoft YaHei",system-ui,sans-serif;padding:28px 32px}
h1{font-size:20px;margin:0 0 4px;font-weight:600}h2{font-size:15px;margin:26px 0 10px;font-weight:600;border-bottom:1px solid #1c222b;padding-bottom:6px}
.sub{color:#667585;font-size:12px;margin-bottom:18px}
table{border-collapse:collapse;width:100%;margin:8px 0 16px;font-size:12.5px}
th,td{border-bottom:1px solid #1c222b;padding:6px 8px;text-align:left;white-space:nowrap}
th{color:#9aa7b6;font-weight:500;font-size:11.5px}td.num,th.num{text-align:right;font-family:ui-monospace,Menlo,monospace}
.up{color:#f05a62}.down{color:#2ebd85}.muted{color:#667585}.warn{color:#f5a524}.bad{color:#ff5c5c}
.kpi{display:flex;gap:12px;flex-wrap:wrap;margin:10px 0}.kpi>div{background:#101318;border:1px solid #1c222b;border-radius:6px;padding:10px 14px;min-width:120px}
.kpi b{display:block;font-size:18px;font-family:ui-monospace,Menlo,monospace;margin-top:4px}
.foot{margin-top:28px;color:#667585;font-size:11.5px}
`;

function tableHtml(cols, rows) {
  const head = cols.map(c => `<th class="${c.num ? 'num' : ''}">${esc(c.label)}</th>`).join('');
  const body = rows.map(r => `<tr>${cols.map(c => `<td class="${c.num ? 'num' : ''} ${c.cls ? c.cls(r) : ''}">${esc(c.get(r))}</td>`).join('')}</tr>`).join('');
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}
function tableMd(cols, rows) {
  const head = `| ${cols.map(c => c.label).join(' | ')} |\n| ${cols.map(() => '---').join(' | ')} |`;
  const body = rows.map(r => `| ${cols.map(c => String(c.get(r) ?? '').replace(/\|/g, '\\|')).join(' | ')} |`).join('\n');
  return `${head}\n${body}`;
}

function buildReportHtml(title, subtitle, sections) {
  const body = sections.map(s => {
    let h = `<h2>${esc(s.title)}</h2>`;
    if (s.kpis) h += `<div class="kpi">${s.kpis.map(k => `<div>${esc(k.label)}<b>${esc(k.value)}</b></div>`).join('')}</div>`;
    if (s.text) h += `<p>${esc(s.text)}</p>`;
    if (s.cols) h += tableHtml(s.cols, s.rows || []);
    return h;
  }).join('\n');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body><h1>${esc(title)}</h1><div class="sub">${esc(subtitle)}</div>${body}<div class="foot">数据来源：同花顺 Bridge / Node 直连 · 本地快照，不联网 · 仅供个人学习研究，不构成投资建议</div></body></html>`;
}

function buildReportMd(title, subtitle, sections) {
  const out = [`# ${title}`, '', `> ${subtitle}`, ''];
  for (const s of sections) {
    out.push(`## ${s.title}`, '');
    if (s.kpis) out.push(...s.kpis.map(k => `- **${k.label}**: ${k.value}`), '');
    if (s.text) out.push(s.text, '');
    if (s.cols) out.push(tableMd(s.cols, s.rows || []), '');
  }
  out.push('---', '数据来源：同花顺 Bridge / Node 直连 · 本地快照，不联网 · 仅供个人学习研究，不构成投资建议');
  return out.join('\n');
}

async function buildReport(ctx, type, params = {}) {
  const now = toBeijingClock();
  const generatedAt = `${now.dateStr} ${String(now.hour).padStart(2, '0')}:${String(now.min).padStart(2, '0')}`;
  if (type === 'daily' || type === 'review') {
    const { dailyReview } = require('./daily-service');
    const r = await dailyReview(ctx, { sinceDays: params.sinceDays || 90, minN: params.minN || 5, code: params.code });
    const stats = r.stats || {};
    const o = stats.overall || {};
    const kpis = [
      { label: '数据来源', value: r.source === 'replay' ? '历史回放' : '实盘快照' },
      { label: '方向样本(3日)', value: String(o.nDir3 || 0) },
      { label: '3日命中率', value: o.hitRate3 != null ? `${Math.round(o.hitRate3 * 100)}%` : '样本不足' },
      { label: '5日命中率', value: o.hitRate5 != null ? `${Math.round(o.hitRate5 * 100)}%` : '样本不足' },
    ];
    // 特征桶
    const rows = [];
    for (const [key, bucket] of Object.entries(stats.buckets || {})) {
      for (const [value, agg] of Object.entries(bucket || {})) {
        if (!agg || !agg.n3) continue;
        rows.push({ key, value, n3: agg.n3, nDir3: agg.nDir3 || 0, hit3: agg.hitRate3 != null ? `${Math.round(agg.hitRate3 * 100)}%` : '样本不足', hit5: agg.hitRate5 != null ? `${Math.round(agg.hitRate5 * 100)}%` : '样本不足' });
      }
    }
    const snapRows = (r.snapshots || []).slice(0, 100).map(s => ({
      date: s.date, code: s.code, name: s.name || '', close: numP(s.close, s.code), score: s.score, signal: s.signal || '',
      grade: s.signalLabel || '',
      o3: s.outcome && s.outcome[3] ? pct(s.outcome[3].ret * 100) : '—',
      o5: s.outcome && s.outcome[5] ? pct(s.outcome[5].ret * 100) : '—',
    }));
    const sections = [
      { title: '统计概览', kpis, text: `统计窗口：近 ${params.sinceDays || 90} 天，方向样本门槛 n≥${params.minN || 5}。${r.source === 'replay' ? '实盘样本不足，以下为历史回放样本（非实盘）。' : ''}` },
      {
        title: '特征命中率', cols: [
          { label: '特征桶', get: x => x.key }, { label: '取值', get: x => x.value },
          { label: 'n3', get: x => x.n3, num: true }, { label: '方向样本', get: x => x.nDir3, num: true },
          { label: '3日命中', get: x => x.hit3, num: true }, { label: '5日命中', get: x => x.hit5, num: true },
        ], rows,
      },
      {
        title: '每日快照', cols: [
          { label: '日期', get: x => x.date }, { label: '代码', get: x => x.code }, { label: '名称', get: x => x.name },
          { label: '收盘', get: x => x.close, num: true }, { label: '评分', get: x => x.score, num: true },
          { label: '信号', get: x => x.signal }, { label: '分级', get: x => x.grade },
          { label: '3日', get: x => x.o3, num: true }, { label: '5日', get: x => x.o5, num: true },
        ], rows: snapRows,
      },
    ];
    const rules = (r.rules || []).map(l => `- ${l.text}`);
    if (rules.length) sections.push({ title: '自动规则', text: rules.join('\n') });
    return { type, title: type === 'daily' ? '每日快照与复盘报告' : '复盘统计报告', subtitle: `生成时间 ${generatedAt} · 近 ${params.sinceDays || 90} 天`, sections, data: r, generatedAt };
  }

  if (type === 'portfolio') {
    const { listPositions, listTrades } = require('./portfolio-service');
    const r = await listPositions(ctx, { capital: params.capital });
    const t = listTrades(ctx, {});
    const posCols = [
      { label: '代码', get: x => x.code }, { label: '名称', get: x => x.name }, { label: '数量', get: x => x.qty, num: true },
      { label: '成本', get: x => numP(x.avgCost, x.code), num: true }, { label: '现价', get: x => numP(x.price, x.code), num: true },
      { label: '浮动盈亏', get: x => money(x.floatPnl), num: true, cls: x => x.floatPnl >= 0 ? 'up' : 'down' },
      { label: '浮盈亏%', get: x => pct(x.floatPct), num: true, cls: x => x.floatPct >= 0 ? 'up' : 'down' },
      { label: '固化止损', get: x => numP(x.stop, x.code), num: true, cls: x => x.stopBroken ? 'bad' : '' },
      { label: '仓位%', get: x => x.positionPct != null ? `${num(x.positionPct, 1)}%` : '—', num: true },
    ];
    const tradeRows = t.slice(0, 200).map(x => ({ ...x, dateStr: String(x.date || '').slice(0, 10) }));
    const sections = [
      {
        title: '账户汇总', kpis: [
          { label: '持仓数', value: String(r.positions.length) },
          { label: '总市值', value: money(r.total.marketValue) },
          { label: '浮动盈亏', value: money(r.total.floatPnl) },
          { label: '浮动盈亏%', value: pct(r.total.floatPct) },
          { label: '已实现盈亏', value: money(r.total.realizedPnl) },
          { label: '仓位占比', value: r.total.positionPct != null ? `${num(r.total.positionPct, 1)}%` : '—' },
        ],
      },
      { title: '持仓明细', cols: posCols, rows: r.positions },
      {
        title: '交易流水', cols: [
          { label: '日期', get: x => x.dateStr }, { label: '代码', get: x => x.code }, { label: '名称', get: x => x.name },
          { label: '方向', get: x => x.action === 'buy' ? '买入' : '卖出' }, { label: '数量', get: x => x.qty, num: true },
          { label: '价格', get: x => numP(x.price, x.code), num: true }, { label: '费用', get: x => num(x.fee), num: true },
        ], rows: tradeRows,
      },
    ];
    return { type, title: '持仓报告', subtitle: `生成时间 ${generatedAt}`, sections, data: { ...r, trades: t }, generatedAt };
  }

  if (type === 'risk') {
    const { getPortfolioRisk } = require('./portfolio-service');
    const r = await getPortfolioRisk(ctx, { codes: params.codes, count: params.count || 120 });
    const m = r.metrics || {};
    const kpis = [
      { label: '标的数', value: String((r.codes || []).length) },
      { label: '有效独立标的', value: m.effectiveBets != null ? num(m.effectiveBets) : '—' },
      { label: '平均两两相关', value: m.avgCorr != null ? num(m.avgCorr, 3) : '—' },
      { label: '组合年化波动', value: m.portVolAnnPct != null ? `${num(m.portVolAnnPct)}%` : '—' },
      { label: '集中度 HHI', value: m.herfindahl != null ? num(m.herfindahl, 3) : '—' },
      { label: '权重模式', value: r.weightsMode || '—' },
    ];
    const rows = (r.codes || []).map(c => {
      const p = r.perCode[c] || {};
      return {
        code: c, name: p.name || '', weight: p.weight != null ? `${num(p.weight * 100, 1)}%` : '—',
        ret: pct(p.retPct), vol: p.volAnnPct != null ? `${num(p.volAnnPct)}%` : '—',
        atr: p.atrPct != null ? `${num(p.atrPct)}%` : '—', corr: p.avgCorrToOthers != null ? num(p.avgCorrToOthers, 3) : '—',
      };
    });
    const flags = [];
    for (const p of (m.overweight || [])) flags.push(`单票超仓：${p} ${(r.perCode[p] || {}).name || ''} 权重 ${num((r.perCode[p] || {}).weight * 100, 1)}%`);
    for (const hp of (r.highCorrPairs || [])) flags.push(`高相关：${hp.a} × ${hp.b} ρ=${num(hp.r, 3)}`);
    const sections = [
      { title: '组合风险画像', kpis, text: flags.length ? `风险提示：\n${flags.join('\n')}` : '无超仓/高相关提示' },
      {
        title: '单票画像', cols: [
          { label: '代码', get: x => x.code }, { label: '名称', get: x => x.name },
          { label: '权重', get: x => x.weight, num: true }, { label: '区间涨跌', get: x => x.ret, num: true },
          { label: '年化波动', get: x => x.vol, num: true }, { label: 'ATR%', get: x => x.atr, num: true },
          { label: '均相关', get: x => x.corr, num: true },
        ], rows,
      },
    ];
    return { type, title: '组合风险报告', subtitle: `生成时间 ${generatedAt} · 窗口 ${r.window ? `${r.window.startDate} ~ ${r.window.endDate}` : '—'}`, sections, data: r, generatedAt };
  }

  if (type === 'backtest') {
    const { run } = require('./backtest-service');
    const r = await run(ctx, { ...params });
    const kpis = [
      { label: '总收益', value: pct(r.totalReturnPct) },
      { label: '年化', value: pct(r.annualizedReturnPct) },
      { label: '买入持有', value: pct(r.buyHoldReturnPct) },
      { label: '最大回撤', value: `-${num(r.maxDrawdownPct)}%` },
      { label: '胜率', value: r.winRate != null ? `${r.winRate}%` : '—' },
      { label: '盈亏比', value: r.profitFactor != null ? String(r.profitFactor) : '—' },
      { label: '交易次数', value: String(r.numTrades) },
      { label: '夏普', value: r.sharpe != null ? num(r.sharpe) : '—' },
    ];
    const trades = (r.trades || []).map(x => ({
      buyDate: x.buyDate || x.buyIdx || '', sellDate: x.sellDate || x.sellIdx || '',
      buyPrice: numP(x.buyPrice, r.code), sellPrice: numP(x.sellPrice, r.code), ret: pct(x.returnPct), reason: x.reason || x.exitReason || '',
    }));
    const sections = [
      { title: '回测结果', kpis, text: `标的 ${r.code} · 策略 ${r.strategyLabel}（${r.strategyDescribe}）· 周期 ${r.period} · ${r.bars} 根 · 手续费 ${r.fee} · 滑点 ${r.slippage}` },
      {
        title: '交易明细', cols: [
          { label: '买入日期', get: x => x.buyDate }, { label: '卖出日期', get: x => x.sellDate },
          { label: '买入价', get: x => x.buyPrice, num: true }, { label: '卖出价', get: x => x.sellPrice, num: true },
          { label: '收益', get: x => x.ret, num: true, cls: x => String(x.ret).startsWith('-') ? 'down' : 'up' },
        ], rows: trades,
      },
    ];
    return { type, title: '回测报告', subtitle: `生成时间 ${generatedAt}`, sections, data: r, generatedAt };
  }

  throw new Error(`未知报告类型 "${type}"，可选: daily|review|portfolio|risk|backtest`);
}

/**
 * 导出报告
 * @returns {{filename, mime, content, outPath, model}}
 */
async function exportReport(ctx, { type = 'daily', format = 'md', params = {}, save = true } = {}) {
  const fmt = String(format || 'md').toLowerCase();
  if (!['md', 'html', 'json'].includes(fmt)) throw new Error('format 仅支持 md|html|json');
  const model = await buildReport(ctx, type, params);
  let content;
  let mime;
  if (fmt === 'json') {
    content = JSON.stringify({ title: model.title, subtitle: model.subtitle, generatedAt: model.generatedAt, data: model.data }, null, 2);
    mime = 'application/json; charset=utf-8';
  } else if (fmt === 'html') {
    content = buildReportHtml(model.title, model.subtitle, model.sections);
    mime = 'text/html; charset=utf-8';
  } else {
    content = buildReportMd(model.title, model.subtitle, model.sections);
    mime = 'text/markdown; charset=utf-8';
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `${type}-${stamp}.${fmt === 'md' ? 'md' : fmt}`;
  let outPath = null;
  if (save) {
    const dir = resolvePath(ctx.config, (ctx.config.storage && ctx.config.storage.exportsDir) || 'data/exports');
    fs.mkdirSync(dir, { recursive: true });
    outPath = path.join(dir, filename);
    fs.writeFileSync(outPath, content, 'utf8');
  }
  return { filename, mime, content, outPath, model };
}

module.exports = { buildReport, exportReport };
