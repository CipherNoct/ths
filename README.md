# thsWorkbench

同花顺自选股实时监控 + 后台量化计算工作台。
以 [`ths-cli`](../ths-cli) 为基座完全迁入并深度适配：单 Node 进程（HTTP/WS 网关 + 实时轮询 + 后台量化调度 + SQLite），浏览器本地 Web 界面（Vue 3 + TypeScript + ECharts）。

> 仅用于个人学习与研究，行情数据来自同花顺公开接口（Bridge 油猴 / Node 直连降级），不提供自动下单，不构成投资建议。观察信号仅为盘中量化提示，不是买卖指令。

## 功能总览

- **实时监控主屏**：自选股 ∪ 持仓，交易时段分层轮询（默认 5s，2–30s 可配），吸顶表格、分组/筛选/排序/锁定排序、列设置、分时 sparkline、价格闪动、行内风险/观察徽标、右侧详情抽屉、观察流。
- **三栏布局**：左侧主导航（品牌/分组导航/市场脉搏/连接状态）+ 主工作区 + 右侧市场雷达（板块领涨/主力资金/自选速览/告警动态，监控台与告警页显示）；<1280px 自动折叠右栏并在顶部显示紧凑指数条，<768px 使用底部导航。
- **硬风控告警**（边沿触发 + 迟滞 + 冷却）：破固化止损、破支撑、触压力、追高红线、急跌、放量、涨跌停；启动补发每日一次；页面内 Toast（严重/警告不自动消失）+ 提示音 + 浏览器通知可选。
- **盘中分时量化（观察提示）**：VWAP / 偏离、1/3/5 分钟涨速、日内位置、量能估算、相对大盘强弱、5 分钟 MACD/均线；独立 `observe` 通道，不弹强告警、不写买卖指令。
- **个股详情**：ECharts K 线（日/周/月/60 分/120 分；MA/BOLL/支撑压力/止损叠加；成交量/MACD/KDJ/RSI 副图；十字光标联动、OHLC 顶部信息条、滚轮缩放/拖拽/全屏/导出图）；分时图（对称昨收坐标 + VWAP + 成交量）；量化面板（评分仪表、六因子、多周期共振、矛盾提示、盘中特征、持仓卡）；F10 / 复盘快照 / 观察信号 Tab。
- **后台量化任务**（内置调度器）：参照位刷新、K 线增量、个股技术面/评分/信号/多周期、盘中特征落库、大盘/指数/环境系数、板块/资金流、分时刷新、组合风控画像与破位违规计数、15:05 日终快照/回填/复盘/规则/池建议（启动补跑 + 当日幂等）、数据维护（保留期清理/备份/checkpoint）。
- **市场情绪**：三大指数卡、市场宽度条、环境仓位系数、指数 MA20 趋势；行业板块 Treemap + 排行、概念热点、资金流排行图、龙虎榜、涨跌幅/技术形态排行榜。
- **持仓与风控**：持仓台账（建仓自动固化止损、加仓保留止损、T+1/整手/费用估算/铁律提示）、交易流水与 CSV 导出、组合风险画像（相关矩阵热力图、有效独立标的、HHI、波动、高相关/超仓提示）、仓位计算器（环境系数修正）。
- **选股扫描**：11 种技术条件 AND 组合、参数面板、自选/代码/关键词建池、`only-hot` 大盘门控、保存预设、一键加自选。
- **策略回测**：ma-cross / rsi / macd / score / resonance / buy-hold；ATR 止损、滑点、一字板约束；权益曲线 + 回撤 + 交易明细。
- **告警与复盘中心**：告警时间线筛选/确认/静默/批量确认；复盘统计（方向样本 nDir 口径、特征桶、环境×信号交叉表、快照表、池建议确认应用）；自动规则与经验教训；历史回放；MD/HTML/JSON 报告导出。
- **设置与系统**：轮询/阈值/观察信号开关、账户资金、主题（深浅/系统）、涨跌配色（红涨绿跌/绿涨红跌/色觉友好）、密度、保留期、数据校验/备份/旧数据导入、网络访问状态、调度任务启停/立即运行/运行历史。
- **安全**：默认只监听 `127.0.0.1` 无认证；可配置局域网监听并启用访问 Token（HTTP + WebSocket 同步校验）；Host/Origin/Content-Type 校验、备份/导入路径白名单、SQL 参数化、敏感文件权限 0600。

## 快速开始

环境要求：Node.js ≥ 22.5（使用内置 `node:sqlite`；当前开发环境 v26）。

```bash
# 一键启动（推荐）：自动检查 Node 版本 → 安装依赖 → 构建前端 → 启动 Bridge → 启动 Workbench → 输出状态
./start.sh
# 打开 http://127.0.0.1:19500

# 其他命令
./start.sh status      # 服务状态（含 Bridge 连接数/油猴是否在线/监控池/Token 一致性）
./start.sh logs        # 实时跟随日志
./start.sh restart     # 重启整个服务栈
./start.sh stop        # 停止 Workbench 与 Bridge
./start.sh build       # 强制重新构建前端
./start.sh doctor      # 环境排障
./start.sh open        # 在浏览器打开工作台
# 可选：./start.sh start --open（启动后顺便打开浏览器）

# 油猴脚本：浏览器安装 scripts/tonghuashun.user.js，并打开任一 10jqka.com.cn 页面
# （未连接时工作台自动降级直连，Bridge 连接后在状态中显示「油猴已连接」）
```

> `npm start` 仅启动 Workbench（适合 systemd/已单独运行 Bridge 的场景）；`npm run bridge` 单独启动 Bridge Server。

- **无 Bridge 也能用**：数据源策略 `auto` 会自动降级到 Node 直连（`d.10jqka.com.cn`）：个股/ETF 实时行情、日/周/月/60 分 K 线、分时、大盘/指数、板块/资金流/排行/龙虎榜/F10 均可直连；**搜索联想、120 分/季线、板块指数（88xxxx）**依赖 Bridge。
- 名称解析在搜索不可用时会用直连行情里的名称兜底；同花顺搜索接口不可用时回退到候选词接口（东方财富/腾讯）→ 本地名称缓存，可用 `config.json` 的 `dataSource.searchFallback: false` 关闭第三方搜索兜底（仅代码/名称查找，不用于任何行情数据）。
- 价格精度按品种自适应：A 股个股 2 位小数；ETF/基金（5/15/16/18 开头）、债券/可转债（1 开头）、B 股（20/90 开头）3 位小数；输入框不做小数位限制。
- bridge token：首次生成且未配置时会取 `scripts/tonghuashun.user.js` 的 `CONFIG.token` 写入 `config.json`；已有自定义 token 不再被静默覆盖（不一致时会告警，可用 `scripts/doctor.sh --fix` 对齐）。
- 页面在「设置 → 外观」可切换主题/涨跌配色/密度；深色默认、浅色、色觉友好配色均已内置。
- 布局：左侧主导航（品牌/分组导航/市场脉搏/连接状态）+ 主区 + 右侧市场雷达（监控台/告警页）；<1280px 折叠右栏并显示紧凑指数条，<768px 底部导航。
- 页面实时数据通过 WebSocket 推送；断线自动重连（1→2→5→10s）并重新拉取 snapshot 对账。

### 后台常驻脚本

```bash
scripts/start.sh start      # 启动工作台（自动构建前端如缺失）
scripts/start.sh status
scripts/start.sh stop
scripts/bridge.sh start     # 启动 Bridge Server
scripts/doctor.sh           # 环境排障（node/config/依赖/Bridge/油猴 token/目录权限）
```

systemd 示例见 `docs/deploy/ths-workbench.service` 与 `docs/deploy/ths-bridge.service`。

## 目录结构

```
thsWorkbench/
├── workbench.js                 # 工作台服务入口（单进程）
├── bridge-server.js             # Bridge Server 入口（独立进程，端口 19429）
├── config.example.json          # 配置模板（config.json gitignore）
├── src/
│   ├── core/                    # 纯计算模块（从 ths-cli 迁入：指标/形态/评分/信号/支撑压力/回测/风控/复盘/回放/告警引擎/分时量化）
│   ├── datasource/              # 数据源层（Bridge 优先 → Node 直连降级；parsers/net/bridge-client）
│   ├── services/                # 服务层（行情/K线/分析/市场/持仓/扫描/回测/每日复盘/报告/设置/认证/观察信号）
│   ├── realtime/                # 轮询引擎 Poller、调度器 Scheduler、任务注册、事件总线
│   ├── server/                  # HTTP 路由/静态托管/WS Hub/Track 推送
│   ├── store/                   # SQLite schema、各 repository、旧数据导入、原子写工具
│   ├── bridge/                  # Bridge Server 实现（registry/ws-hub/router）
│   ├── shared/                  # Bridge 协议/安全序列化
│   └── report/, render/         # 报告/渲染辅助（迁入保留）
├── web/                         # Vue 3 + TypeScript + Vite + ECharts 前端
│   ├── src/styles/              # 设计 Token（深/浅/色觉友好）、基础组件样式
│   ├── src/charts/              # ECharts 主题/useEChart/K线/分时/权益/板块Treemap/资金流/相关矩阵/Sparkline
│   ├── src/components/          # 顶栏/侧栏/市场字幕条/命令面板/Toast/Drawer/Modal/交易弹窗
│   ├── src/stores/              # Pinia：app / quotes / market
│   └── src/views/               # 监控台/个股详情/告警复盘/市场情绪/持仓风控/选股扫描/策略回测/设置
├── scripts/                     # bridge.sh、start.sh、doctor.sh、tonghuashun.user.js
├── docs/                        # DESIGN.md、UI_DESIGN.md、legacy/、deploy/
├── tests/                       # Vitest（357 用例：核心计算/解析/本地 store/服务层/API+WS/认证/调度）
└── data/                        # 运行时生成：workbench.db、exports/、backups/、logs/
```

设计文档：
- 系统架构/数据模型/任务/API：[`DESIGN.md`](DESIGN.md)
- 页面交互/图表规范/设计 Token/反模式：[`UI_DESIGN.md`](UI_DESIGN.md)
- 原 ths-cli 文档归档：`docs/legacy/`

## 配置（config.json）

由 `config.example.json` 生成，运行时可在设置页修改的项存于 SQLite `settings` 表并覆盖配置默认值。

```json
{
  "server": { "host": "127.0.0.1", "port": 19500, "lanEnabled": false, "authToken": "" },
  "bridge": { "host": "127.0.0.1", "port": 19429, "token": "自动生成", "requestTimeout": 30000 },
  "dataSource": { "strategy": "auto", "timeoutMs": 10000, "maxConcurrency": 4, "scanDelayMs": 500, "searchFallback": true },
  "realtime": { "pollIntervalMs": 5000, "alertRules": { "chasePct": 7, "dropPct": -5, "volRatio": 3, "cooldownSec": 300 }, "observeEnabled": true },
  "scheduler": { "klineRefreshSec": 60, "technicalSec": 180, "marketRefreshSec": 300, "sectorsRefreshSec": 600, "riskSec": 300, "dailyCloseTime": "15:05" },
  "retention": { "ticksDays": 30, "trendDays": 60, "alertsDays": 180, "jobRunsDays": 30, "auditDays": 30, "quantDays": 30, "marketDays": 30, "backtestDays": 180 }
}
```

### 开启局域网 / 手机访问

编辑 `config.json`：

```json
"server": { "host": "0.0.0.0", "port": 19500, "lanEnabled": true, "authToken": "请替换为你自己的随机 Token" }
```

重启后首次打开页面输入 Token 即可（存于 localStorage，提交时通过 `Authorization: Bearer`；WebSocket 握手同样校验）。默认 `127.0.0.1` 无认证。

## 数据与旧数据导入

- 主存储：`data/workbench.db`（SQLite WAL）：自选、持仓、交易流水、名称、最新行情、tick、分时点、K 线缓存、告警、量化结果、市场快照、每日快照/outcome、经验/规则、池建议、扫描预设、回测记录、任务运行记录、watch_state。
- 默认自动迁移：若 `data/state.json`、`data/cache/ths.json`、`data/ledger/trades.jsonl`、`data/realtime/alerts/*.jsonl`、`data/daily/*` 存在，启动时幂等导入；也可在「设置 → 数据与存储」手动触发。
- 数据校验/备份：`GET /api/data/verify`、`POST /api/data/backup`，或设置页按钮；`data_maintenance` 任务每日自动清理超期数据并备份（保留最近 7 个）。

## 测试与构建

```bash
npm test            # vitest（377 用例，不联网；数据源/服务注入桩）
npm run build:web   # 构建前端到 web/dist
npm run typecheck   # vue-tsc 类型检查（可选）
```

测试覆盖：迁入的纯计算与解析测试 + 新增 store/legacy import、盘中特征与观察信号、服务层（K 线缓存/降级、行情/分时、分析、持仓/T+1/止损违规、扫描、回测、复盘/回放/建议、报告、watch 告警、设置校验）、认证与调度器、HTTP API + WebSocket 集成、价格精度与审查修复回归。

## 与 ths-cli 的迁移说明

- **迁入**：全部纯计算模块、数据源、解析器、Bridge Server、协议、油猴脚本、fixtures 与核心测试；`ITERATION_PLAN.md` 等历史文档归档至 `docs/legacy/`。
- **重构**：`lib/commands/*` 业务逻辑拆为 `src/services/*` + REST API；`lib/cache.js`/`state-store`/`watch-journal`/`daily-store` 改为 SQLite repository；`cli.js`、`lib/tui`、`lib/render` 终端渲染与 CLI 分发不再作为入口运行。
- **深度适配**：新增盘中分时特征与观察信号引擎、SQLite 持久化、内置调度器（交易时段感知/单飞/退避/任务记录/启动补跑）、WebSocket 实时推送、设置/认证、Vue 3 + ECharts 工作台（实时监控/个股图表/复盘/市场/持仓风控/扫描/回测/设置）。
- 数值口径由迁入的 `src/core/*` 纯函数保证，与 ths-cli 一致（评分/信号/指标/回测/风控/复盘窗口等）。

## 免责声明

本项目仅用于个人学习与研究，行情数据来自同花顺公开接口。请勿用于商业用途或高频请求；对数据准确性不作任何保证。使用前请知悉同花顺相关服务条款。

## 许可

MIT（见 `LICENSE`）。行情数据版权归同花顺所有；本项目仅供个人学习研究。
