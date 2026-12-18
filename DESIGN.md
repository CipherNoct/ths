# thsWorkbench 设计方案

> 同花顺自选股实时监控 + 后台量化计算工作台
> 基座：`/home/yang/project/ths-cli`（完全迁入，深度适配）
> 日期：2026-12-18
> 状态：已实施（P0–P5 完成；下方为原始架构设计，实际实现补充说明见文首「实施更新」）
> 页面交互与图表规范见 [`UI_DESIGN.md`](./UI_DESIGN.md)


## 实施更新（2026-12-18）

- **实际目录**：`workbench.js` / `bridge-server.js` / `src/{core,datasource,services,realtime,server,store,bridge,shared,report,render}` / `web/src/{api,stores,styles,charts,components,views,composables}` / `scripts` / `tests` / `docs`。
- **前端布局**：采用「左主导航（品牌+分组导航+市场脉搏+连接状态）+ 主区 + 右市场雷达（监控台/告警页）」双栏结构；顶栏 52px；移动端 <768px 底部导航；设计细节见 `UI_DESIGN.md` 与 README（原 `UI_DESIGN.md` 的虚拟滚动/ReKa UI/Playwright/design-tokens.json 生成链路属于路线图，尚未全部落地；当前 Token 定义在 `web/src/styles/tokens.css`）。
- **价格精度**：按品种自动判定（A 股 2 位；ETF/基金/债券/B 股 3 位），输入框 step=any；前后端、图表、报告一致（`priceDigits`）。
- **搜索兜底**：Bridge 搜索失败时可回退第三方候选词（东方财富/腾讯），仅用于代码/名称/拼音解析，可由 `dataSource.searchFallback=false` 关闭，不用于行情/K线数据。
- **安全加固**：Host/Origin/Content-Type 校验、备份/导入路径白名单、token 常量时间比较、Bridge WS token 校验、认证失败清理；局域网 Token 浏览器端保存在 localStorage（非 HttpOnly Cookie，单机本地工具场景）。
- **调度**：量化/K线/市场/风控任务在非交易时段（工作日 09:00–15:35 之外）仅首次启动运行；日终 `daily_close` 仅工作日；`data_maintenance` 每日含周末运行并清理量化历史/市场快照/回测记录，备份保留最近 7 份。
- **日志**：`data/logs/workbench.log` 为结构化/时间戳文本（未实现按日轮转），`logs/workbench-stdout.log` 为脚本转发输出；审计记录 API 失败与数据源调用。

---

## 1. 设计结论（问答确认记录）

| 决策项 | 结论 |
|---|---|
| 产品形态 | **本地 Web 工作台**：Node 后端（REST + WebSocket）+ 浏览器 SPA |
| 基座迁移 | **整体迁入，只保留服务**：全部源码/测试/脚本/油猴脚本迁入，重构为内部 service 层，不再保留 `ths` CLI 命令入口；保留独立 Bridge Server 子系统 |
| 运行架构 | **单服务进程 + 内置调度**：workbench 服务内集成 HTTP/WS 网关、实时轮询引擎、量化任务调度器；Bridge Server 保持独立进程 |
| 持久化 | **SQLite 内置为主**（`node:sqlite`，零额外依赖），兼容导入原 `data/` JSON 与 JSONL |
| 后台量化范围 | 全部覆盖：个股技术面量化、盘中分时量化、组合与风控量化、选股/回测/复盘回路（功能丰富优先，分期实现） |
| 页面范围 | 实时监控主屏、个股详情分析、告警与复盘中心、市场情绪与持仓风控（+ 扫描/回测/设置） |
| 告警边界 | **硬风控 + 观察信号**：原日线阈值边沿告警保留为硬风控；新增盘中量化信号仅作为低优先级「观察提示」，不冒充买卖指令 |
| 通知渠道 | **页面内实时提醒**（WebSocket 推送 + 弹窗/声音/浏览器 Notification API）；不接外部 webhook |
| 前端技术栈 | **Vite + Vue 3 + ECharts** |
| 访问与安全 | **默认仅本机 127.0.0.1 无认证；可配置开启局域网 + 访问 Token** |
| 刷新节奏 | **分层节奏**：盘中行情默认 5s（可配 2–30s），盘中特征随 tick 增量计算，个股技术面 1–5 分钟/事件驱动，日终 15:05 后全量任务 |

### 重要边界（沿用 ths-cli 克制原则）

- **不自动下单 / 不接券商委托**，工作台只做研究、监控、量化与风控提示。
- **不接多数据源/付费源**，同花顺 Bridge + Node 直连降级链路不变。
- **不做 Level2/逐笔**（无数据源）；分时级特征基于现有快照 + 分时接口。
- 观察信号明确标注「观察提示」，与硬风控告警在数据模型、UI 样式、推送优先级上分离。

---

## 2. 目标与总体架构

### 2.1 目标

1. 完全承接 ths-cli 已有能力：搜索、行情、K 线、分时、技术分析、评分/信号、扫描、回测、持仓台账、每日学习回路、盘中告警、组合风控、报告导出、数据校验/备份。
2. 将「一次性 CLI 命令」重构为「常驻服务 + 结构化数据 + 实时推送」：
   - 实时层：交易时段按分层节奏拉取自选池（∪ 持仓）行情，边沿触发硬风控告警 + 观察提示，持久化 tick/告警。
   - 量化层：后台调度器持续/定时计算个股技术面、盘中特征、组合风控、市场情绪、日终快照与复盘学习回路，结果写库供前端即时查询。
   - 展示层：Vue 3 SPA 多页工作台，WebSocket 实时刷新，ECharts 专业图表。
3. 保持数值口径一致：核心纯函数（指标/评分/信号/形态/支撑压力/回测/风控）从 ths-cli 原样迁入。

### 2.2 进程与端口

```
┌──────────────────────────────┐        ┌──────────────────────────────┐
│  Bridge Server (独立进程)      │        │  Workbench Server (单进程)     │
│  port 19429 (可配)            │◀───────│  port 19500 (可配)            │
│  · /api/call /poll /result    │ HTTP   │  · HTTP REST + 静态托管        │
│  · WebSocket /ws (油猴连接)    │        │  · WebSocket /ws (前端实时推送) │
│  · token 认证                 │        │  · QuotePoller 实时轮询       │
└──────────────▲───────────────┘        │  · Scheduler 后台量化调度     │
               │ 长轮询/WS               │  · SQLite (data/workbench.db)│
      ┌────────┴────────┐               └──────────▲───────────────────┘
      │ 浏览器油猴脚本    │                          │ REST + WS
      │ 10jqka 页面上下文 │                          │
      └─────────────────┘               ┌──────────┴───────────────────┐
        fetch + 认证头 + cookie          │ 浏览器 SPA (Vue3 + ECharts)   │
               │                         │  http://127.0.0.1:19500      │
               ▼                         └──────────────────────────────┘
        quota-h / news / d.10jqka
               ▲
               │ Node 直连降级 (d.10jqka.com.cn)
     Workbench DataSource (auto: bridge 优先 → direct)
```

- **Bridge Server 独立**：保留 ths-cli `server.js` + `lib/server/*` + `lib/shared/protocol.js` + `lib/client/bridge-client.js` + `scripts/tonghuashun.user.js`，端口、token、协议不变，油猴脚本零改动可用。
- **Workbench Server 单进程**：网关 + 实时引擎 + 调度器 + 数据访问共进程；崩溃风险通过优雅退出、任务失败隔离、数据原子写控制。后续如需扩展可平滑拆分（接口先按 service 边界划分）。
- **默认只监听 127.0.0.1**；开启局域网时监听 `0.0.0.0` 并要求访问 Token（`Authorization: Bearer` 或登录后 Cookie）。

### 2.3 技术栈与依赖

| 层 | 选型 | 说明 |
|---|---|---|
| 运行时 | Node.js ≥ 22.5（当前 v26.13.1） | 使用内置 `node:sqlite`（`DatabaseSync`） |
| 后端 HTTP | `node:http` + 自研轻量路由 | 不引入 Express；复用 `ws` 包 |
| 实时推送 | WebSocket（`ws`） | 已有依赖；前端断线重连 + 重连后全量快照 |
| 数据库 | SQLite（WAL 模式） | 单写者（单进程）；busy_timeout；prepared statements |
| 前端 | Vue 3 + TypeScript + Vite + ECharts + Pinia | 构建产物 `web/dist` 由后端静态托管；设计系统/图表规范见 `UI_DESIGN.md`（自建 Token + 原语 + Reka UI 行为层） |
| 测试 | Vitest | 迁移 ths-cli 543 个用例中纯函数/解析器/数据源用例，新增服务/接口/调度/前端关键逻辑测试 |

后端不新增运行时依赖（仅 `ws`）；前端 `vue`、`vite`、`@vitejs/plugin-vue`、`echarts` 为依赖。

---

## 3. 目录结构与迁移映射

### 3.1 目录结构

```
thsWorkbench/
├── package.json                  # 根：服务端依赖、脚本（start/dev/build/test/bridge）
├── config.example.json           # 配置模板；运行时 config.json（gitignore）
├── workbench.js                  # Workbench 服务入口（替代 cli.js 的调度入口）
├── bridge-server.js              # Bridge Server 入口（原 server.js）
├── src/
│   ├── core/                     # 迁入的纯计算模块（零 IO，原样保留）
│   │   ├── indicators.js  patterns.js  support-resistance.js  score.js
│   │   ├── signal.js  summary.js  factor-series.js  backtest.js
│   │   ├── scanner.js  position.js  portfolio.js  portfolio-risk.js
│   │   ├── iron-rules.js  trade-ledger.js  daily-review.js  replay.js
│   │   ├── watch-engine.js  trading-hours.js  index-kline.js
│   │   └── intraday/             # 新增：盘中分时量化纯函数
│   ├── datasource/               # 迁入 lib/data-source + parsers + net + bridge client
│   │   ├── index.js  direct.js  market/rank/lhb/fundflow/sectors/fundamental 客户端
│   │   ├── parsers/  net.js  bridge-client.js
│   ├── store/                    # 新增：SQLite 层
│   │   ├── db.js  schema.sql  migrations/  legacy-import.js
│   │   ├── repositories/         # watchlist / positions / quotes / klines / alerts / quant / daily ...
│   │   └── atomic.js             # 保留原原子写（导出/备份用）
│   ├── services/                 # 业务服务层（从 lib/commands/* 抽取逻辑）
│   │   ├── watch-service.js  quant-service.js  alert-service.js
│   │   ├── portfolio-service.js  market-service.js  scanner-service.js
│   │   ├── backtest-service.js  daily-service.js  report-service.js
│   │   ├── settings-service.js  auth-service.js  search-service.js
│   ├── realtime/                 # 新增：常驻引擎
│   │   ├── poller.js             # 行情轮询（退避/降级/暂停）
│   │   ├── scheduler.js          # 内置调度器（交易时段感知、单飞、任务记录）
│   │   ├── event-bus.js          # 内部事件 → WS 广播
│   │   ├── intraday-features.js  # 每 tick 增量特征
│   │   └── jobs/                 # 定时任务定义
│   ├── server/                   # 新增：HTTP/WS 网关
│   │   ├── http.js  router.js  ws-hub.js  auth.js  static.js
│   │   └── routes/               # REST 路由
│   ├── bridge/                   # 迁入原 Bridge Server 实现
│   │   ├── registry.js  ws-hub.js  router.js
│   ├── shared/                   # protocol.js  serialize.js
│   └── audit.js → 改造为服务日志（job_runs / request log）
├── web/                          # Vite + Vue 3 + TS + ECharts 前端
│   ├── index.html  vite.config.ts  package.json
│   └── src/
│       ├── main.ts  App.vue  router.ts
│       ├── design/ (design-tokens.json 单一来源)  styles/ (生成 tokens.css/主题)
│       ├── api/ (rest.ts, ws.ts)  stores/ (Pinia)
│       ├── charts/ (useEChart, KlineChart, IntradayChart, Sparkline, ...)
│       ├── components/ (ui 原语、DataTable、CommandPalette、AlertToast、MarketStrip…)
│       ├── views/ (Monitor, StockDetail, AlertsReview, Market, Portfolio, Scanner, Backtest, Settings)
│       └── composables/ (热键/可见性/格式化)
├── scripts/
│   ├── bridge.sh  doctor.sh  tonghuashun.user.js   # 从 ths-cli 迁入
│   ├── dev.sh  build.sh  start.sh
├── tests/                        # 迁入并改造的测试 + 新增测试
├── docs/                         # DESIGN.md + 迁入的参考文档（RENDERING 等归档）
└── data/                         # gitignore
    ├── workbench.db (+ -wal/-shm)
    ├── exports/  backups/  logs/
```

### 3.2 ths-cli 模块迁移映射

| ths-cli 模块 | 去向 | 处理方式 |
|---|---|---|
| `lib/indicators.js` `patterns.js` `support-resistance.js` `score.js` `signal.js` `summary.js` `factor-series.js` `backtest.js` `scanner.js` `position.js` `portfolio.js` `portfolio-risk.js` `iron-rules.js` `trade-ledger.js` `daily-review.js` `replay.js` `watch-engine.js` `trading-hours.js` `index-kline.js` | `src/core/` | **原样迁入**（纯函数，保证数值口径一致）；仅调整 require 路径 |
| `lib/data-source/*` `lib/parsers/*` `lib/net.js` `lib/client/bridge-client.js` | `src/datasource/` | 原样迁入；新增 market/rank/lhb/fundflow/sectors/fundamental 的服务端客户端（逻辑来自 command） |
| `lib/commands/*.js` | `src/services/*` + `routes/` | **拆解重构**：保留业务逻辑与参数语义，剥离 stdout 渲染与 CLI 参数解析；改为返回结构化结果并落库 |
| `lib/commands/helpers.js` | `src/core/quote-format.js` + `src/datasource/` | 拆出 `inferMarket`、`isBoardIndex`、`formatQuote`、`formatKline`、`QUOTE_FIELDS` 等纯函数 |
| `lib/cache.js` `lib/state-store.js` `lib/store/atomic.js` | `src/store/` | K 线/自选/持仓/台账改为 SQLite repository；保留原子写/锁工具用于导出与备份 |
| `lib/realtime/watch-journal.js` | `src/realtime/` + `src/store/` | 状态/告警/tick 落 SQLite；提供可选 JSONL 导出（兼容旧回放工具/人工审计） |
| `lib/daily-store.js` | `src/store/repositories/daily.js` | 快照/经验/规则/replay 入 SQLite，保留数据结构与命名空间区分（实盘/replay） |
| `lib/watch-engine.js` | `src/core/watch-engine.js` | 原逻辑保留；新增 `observe-engine.js`（观察信号，独立等级） |
| `lib/server/*` `lib/shared/*` `server.js` `scripts/tonghuashun.user.js` | `src/bridge/*` `bridge-server.js` `scripts/` | 原样迁入，作为独立 Bridge Server；协议/token/油猴零改动 |
| `lib/tui/*` `lib/render/*` | 归档不参与运行 | 终端渲染与 TUI 不再保留（前端 ECharts 取代）；`docs/RENDERING.md` 归档参考 |
| `lib/report/*`（html/markdown/svg） | `src/services/report-service.js` | 保留报告生成能力，改为工作台导出接口（md/html/json） |
| `cli.js` | `workbench.js` | 不再保留 CLI 命令分发；新增服务入口 |
| `lib/audit.js` | `src/audit.js` | 改造为 DB 审计/任务记录 + 结构化文件日志 |
| `tests/*` | `tests/` | 纯函数/解析器/data-source/fixture 用例直接迁入；命令级测试改写为服务/接口测试 |
| `ITERATION_PLAN.md` / `SKILL.md` / `README.md` | `docs/` 归档 | 方法论与历史计划归档；新 README 另写 |
| `scripts/watch.sh` `daily.sh` `demo.sh` `cache.sh` `completion.bash` | 移除/重写 | `watch.sh`/`daily.sh` 由内置调度器取代；保留 `bridge.sh` `doctor.sh`（适配新路径） |

---

## 4. SQLite 数据模型

数据库文件：`data/workbench.db`（WAL）。所有日期以北京时间（UTC+8）为准；交易日期 `trade_date` 使用 `YYYY-MM-DD`（由 `trading-hours.js` 计算，来自 K 线数据日/快照日）。

### 4.1 核心表

```sql
-- 用户配置/设置（key-value JSON），其余启动配置在 config.json
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,            -- JSON
  updated_at TEXT NOT NULL
);

-- 自选股（池 = watchlist ∪ positions(qty>0)，沿用 M7-0-1）
CREATE TABLE watchlist (
  code TEXT PRIMARY KEY,
  name TEXT,
  market TEXT,
  group_name TEXT DEFAULT '默认',
  tags TEXT DEFAULT '[]',         -- JSON 数组
  note TEXT,
  sort_order INTEGER DEFAULT 0,
  enabled INTEGER DEFAULT 1,
  added_at TEXT NOT NULL
);

-- 持仓快照（复用 portfolio.js 字段口径）
CREATE TABLE positions (
  code TEXT PRIMARY KEY,
  name TEXT,
  market TEXT,
  qty INTEGER NOT NULL DEFAULT 0,
  avg_cost REAL,
  stop_price REAL,                -- 建仓即固化；不随行情漂移
  opened_at TEXT,
  realized_pnl REAL DEFAULT 0,
  violation_streak INTEGER DEFAULT 0,
  violation_start TEXT,
  last_violation_date TEXT,
  note TEXT,
  updated_at TEXT NOT NULL
);

-- 交易流水 append-only（原 data/ledger/trades.jsonl 迁入）
CREATE TABLE trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  name TEXT,
  action TEXT NOT NULL CHECK(action IN ('buy','sell')),
  qty INTEGER NOT NULL,
  price REAL NOT NULL,
  fee REAL DEFAULT 0,
  date TEXT NOT NULL,             -- YYYY-MM-DD
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_trades_code_date ON trades(code, date);

-- 名称缓存（search/quote 解析）
CREATE TABLE names (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 最新行情快照（UI 首屏/POLL 基础）
CREATE TABLE quotes_latest (
  code TEXT PRIMARY KEY,
  name TEXT, market TEXT,
  price REAL, prev_close REAL, open REAL, high REAL, low REAL,
  volume REAL, amount REAL, pct REAL, change REAL,
  pe REAL, pb REAL, total_mv REAL, float_mv REAL,
  turnover_rate REAL, volume_ratio REAL, limit_up REAL, limit_down REAL,
  source TEXT, as_of TEXT, raw_json TEXT, updated_at TEXT NOT NULL
);

-- K 线（按 code + period + adjust + date 唯一）
CREATE TABLE klines (
  code TEXT NOT NULL,
  period TEXT NOT NULL,           -- day/week/month/quarter/60min/120min/... (API 周期)
  adjust TEXT NOT NULL DEFAULT 'forward',
  date TEXT NOT NULL,             -- 日线 YYYY-MM-DD；分钟 YYYY-MM-DD HH:MM
  open REAL, high REAL, low REAL, close REAL,
  volume REAL, amount REAL,
  PRIMARY KEY (code, period, adjust, date)
);
CREATE TABLE kline_meta (
  code TEXT NOT NULL, period TEXT NOT NULL,
  adjust TEXT NOT NULL DEFAULT 'forward',
  fetched_at TEXT NOT NULL,
  source TEXT, as_of TEXT,
  count INTEGER, truncated INTEGER DEFAULT 0,
  forming_checked_at TEXT,
  PRIMARY KEY (code, period, adjust)
);

-- 实时 tick（每轮询每只一条，保留期可配，默认 30 天）
CREATE TABLE quote_ticks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  ts INTEGER NOT NULL,            -- epoch ms
  trade_date TEXT NOT NULL,
  price REAL, pct REAL,
  volume REAL, amount REAL,
  volume_ratio REAL, turnover_rate REAL,
  high REAL, low REAL,
  source TEXT
);
CREATE INDEX idx_ticks_code_ts ON quote_ticks(code, ts);
CREATE INDEX idx_ticks_date ON quote_ticks(trade_date);

-- 分时数据（按日缓存）
CREATE TABLE trend_points (
  code TEXT NOT NULL,
  trade_date TEXT NOT NULL,
  time TEXT NOT NULL,             -- HH:MM
  price REAL, volume REAL, amount REAL,
  avg_price REAL,                 -- 累计均价 VWAP（计算或由 amount/volume 推导）
  PRIMARY KEY (code, trade_date, time)
);

-- 告警（硬风控 + 观察信号统一表，category 区分）
CREATE TABLE alerts (
  id TEXT PRIMARY KEY,            -- `${ts}-${code}-${kind}`
  ts INTEGER NOT NULL,
  trade_date TEXT NOT NULL,
  code TEXT NOT NULL, name TEXT,
  kind TEXT NOT NULL,             -- stop/support/resistance/chase/drop/vol/limitUp/limitDown/...
  category TEXT NOT NULL DEFAULT 'risk',  -- 'risk' | 'observe'
  level TEXT NOT NULL,            -- critical | warn | info | observe
  message TEXT,
  payload_json TEXT,
  startup INTEGER DEFAULT 0,
  acked INTEGER DEFAULT 0,
  acked_at INTEGER,
  snoozed_until INTEGER
);
CREATE INDEX idx_alerts_date_ts ON alerts(trade_date, ts);
CREATE INDEX idx_alerts_code_kind ON alerts(code, kind, ts);

-- 量化结果（通用：按 code/period/trade_date/kind 保存最新或历史）
CREATE TABLE quant_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT,
  kind TEXT NOT NULL,             -- technical_summary / intraday_features / multi_tf / ...
  period TEXT,
  trade_date TEXT,
  computed_at TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  bars_hash TEXT,                 -- 输入数据指纹，未变则跳过重算
  is_latest INTEGER DEFAULT 1
);
CREATE INDEX idx_quant_lookup ON quant_results(kind, code, period, trade_date);
```

### 4.2 量化/复盘相关表

```sql
-- 市场环境快照（market / index / sectors / fundflow / lhb / breadth）
CREATE TABLE market_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  trade_date TEXT NOT NULL,
  kind TEXT NOT NULL,             -- market / index / sectors / fundflow / lhb / turnover
  payload_json TEXT NOT NULL,
  is_latest INTEGER DEFAULT 1
);

-- 每日选股/监控快照（迁自 daily-store snapshots 结构）
CREATE TABLE daily_snapshots (
  trade_date TEXT NOT NULL,
  code TEXT NOT NULL,
  origin TEXT NOT NULL DEFAULT 'live',   -- live | replay
  snapshot_json TEXT NOT NULL,
  outcome_json TEXT,              -- 3/5 日回填结果
  backfilled_at TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (trade_date, code, origin)
);

-- 经验教训 + 自动规则（lessons.json 迁入）
CREATE TABLE lessons (
  id TEXT PRIMARY KEY,
  category TEXT,                  -- 经验/策略/规则/违规...
  code TEXT, text TEXT NOT NULL,
  status TEXT DEFAULT 'active',   -- active/adopted/deprecated
  meta_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 扫描/回测任务定义与结果（可重跑）
CREATE TABLE saved_scans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT, criteria_json TEXT NOT NULL,
  pool_json TEXT, params_json TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE backtest_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL, strategy TEXT NOT NULL,
  params_json TEXT, result_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- 调度任务运行记录
CREATE TABLE job_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job TEXT NOT NULL,              -- quote_poll / quant_technical / market_refresh / daily_close ...
  status TEXT NOT NULL,           -- running/success/error/skipped
  started_at INTEGER NOT NULL, finished_at INTEGER,
  duration_ms INTEGER,
  trigger TEXT,                   -- schedule / event / manual / startup
  meta_json TEXT, error TEXT
);
CREATE INDEX idx_job_runs_job_time ON job_runs(job, started_at);

-- 审计/请求日志（精简）
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  kind TEXT NOT NULL,             -- api / job / error / system
  name TEXT, status TEXT, duration_ms INTEGER,
  detail_json TEXT
);
```

### 4.3 写入与一致性

- 单进程访问 SQLite，开 `PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000;`
- 批量 tick 写入每轮一个事务（50 只 ≈ 50 INSERT，5s 一次，压力极低）。
- 保留策略（`settings.retention`，默认）：`quote_ticks` 30 天、`trend_points` 60 天、`alerts` 180 天、`job_runs` 30 天、`audit_log` 30 天；每天凌晨或启动时清理 + 周度 `VACUUM`/备份。
- 旧数据迁移：`scripts`/启动检测 `data/state.json`、`data/cache/ths.json`、`data/ledger/trades.jsonl`、`data/realtime/*`、`data/daily/*`、`data/replay/*`，一次性导入 SQLite 并保留原文件备份到 `data/backups/legacy-import-<ts>/`。
- `data verify` 逻辑迁移为后台任务/接口：检查各表完整性、K 线缓存新鲜度、JSON 可解析性；`data backup` 通过 SQLite backup API/复制 WAL 检查点到 `data/backups/`。

---

## 5. 后端服务分层

### 5.1 服务层职责

| 服务 | 职责 | 来源命令逻辑 |
|---|---|---|
| `search-service` | 搜索代码/名称/拼音，名称缓存 | `commands/search.js` |
| `quote-service` | 单只/批量行情、分时、大盘成交额 | `quote/quotes/trend/turnover.js` |
| `kline-service` | 多周期 K 线（缓存优先、直连降级、半截 K 线卫生、增量刷新） | `kline.js` + `cache.js` |
| `analysis-service` | 技术分析、评分、信号分级、形态、支撑压力、跨股对比 | `analyze.js` `compare.js` `summary.js` |
| `watch-service` | 自选池/持仓/行情轮询、tick 落库、参照位、告警评估、观察信号 | `watch.js` + `watch-engine.js` |
| `alert-service` | 告警冷却、启停补发、ack/snooze、推送事件、查询 | `watch.js` 告警部分 |
| `portfolio-service` | 持仓台账、交易流水、止损固化、盈亏/仓位/铁律、组合风险、环境系数 | `portfolio.js` `position.js` `risk.js` `portfolio-risk.js` `iron-rules.js` |
| `market-service` | 大盘情绪、涨跌家数、指数趋势（MA20/支撑压力）、板块、资金流、龙虎榜、F10、排行 | `market.js` `indices.js` `sectors.js` `fundflow.js` `lhb.js` `fundamental.js` `rank.js` |
| `scanner-service` | 11 条件选股、`--only-hot` 方向门控、预设管理 | `scan.js` `scanner.js` |
| `backtest-service` | 6 类策略回测（ma-cross/rsi/macd/score/resonance/buy-hold）+ 约束选项 | `backtest.js` |
| `daily-service` | 每日快照、3/5 日回填、复盘统计、经验/规则、replay、池建议 | `daily.js` `daily-review.js` `replay.js` `daily-store.js` |
| `report-service` | md/html/json 报告导出（日报/复盘/回测/风控/持仓） | `report.js` `report/*` |
| `settings-service` | 轮询节奏、阈值、账户资金、主题、保留期、局域网开关 | 新增 |
| `auth-service` | 可选 Token 校验/登录会话 | 新增 |
| `scheduler` | 任务注册、交易时段感知、单飞、退避、记录 | 新增 |

### 5.2 数据源层适配

- 保留 `src/datasource/index.js` 的 `createDataSource/fromContext` 语义，改为 `createDataSource({ strategy, bridgeCall, onApi })`；策略 `auto|bridge|direct` 与 `config.dataSource.strategy` 不变。
- 批量行情：Bridge 一次多只；降级直连并发 ≤ 4 + 单只一次重试 + `warnOnce`；失败只影响单只。
- 新增服务端客户端（从原 command 抽离）：`market.js`（大盘情绪/涨跌家数）、`sectors.js`、`fundflow.js`、`rank.js`、`lhb.js`、`fundamental.js`、`index` 指数 K 线（直连优先）。
- 所有数据访问带 `source/asOf`，UI 显式展示来源与行情时间；收盘后价与 K 线 close 差异 >0.5% 打 ⚠（M7-1-4 保留）。
- **请求节流**：数据源层内置令牌桶/并发上限（默认并发 4、扫描延迟 500ms 可配），供轮询/量化/扫描共用，降低 WAF 风险。

---

## 6. 实时监控引擎

### 6.1 监控池与参照位

- 监控池 = **自选股 ∪ 持仓（qty > 0）**，持仓打「持仓」标，自选可有分组/标签；板块指数（88xxxx / isBoard）只展示不参与告警。
- 交易时段启动（或池变更、或每 30 分钟刷新）时计算静态参照位：
  - `support` / `resistance`：剔除在途末根的日 K（前复权，120 根）经 `detectSR` 取最近支撑压力；
  - `stop`：持仓固化 `stop_price`（永不漂移）；
  - `limitUp/limitDown`：行情或 K 线推算；
  - 保留日 K 与 `buildSummary` 结果供详情页即时展示（内存 + quant_results）。
- 静态参照位刷新失败沿用旧值并记录 warning；不阻塞轮询。

### 6.2 轮询与交易时段

- 时段判定完全复用 `trading-hours.js`：`pre / auction / am / lunch / pm / post / weekend`，北京时区 UTC+8 固定偏移。
- 仅 `auction/am/pm` 轮询；`pre/lunch` 等待下一时段边界，降低请求；周末/收盘后停止行情轮询但调度器继续执行日终任务。
- 默认 `pollIntervalMs = 5000`，可配 2000–30000；支持页面暂停/恢复、立即刷新。
- 失败处理：单 tick 独立 try/catch；连续失败指数退避（5s→10s→…→300s 上限），≥3 次记录提示，恢复自动回到正常间隔；全部无有效行情时熔断本轮不评估。
- 脏数据过滤：`price <= 0` / 缺失视为无行情；冻结判定（`price==prevClose && pct==0 && volume==0`）沿用，抑制节假日/停牌假穿越。
- Bridge 不可用自动降级 direct（auto 策略）；在状态栏显示当前数据源与连接状态（Bridge 在线客户端数 / direct 降级）。

### 6.3 硬风控告警（迁移 `watch-engine.js` 原语义）

阈值默认：`chasePct=7`、`dropPct=-5`、`volRatio=3`、`hystFrac=0.005`、`armPct=0.5`、`armVolFrac=0.9`；冷却默认 5 分钟（按 `code+kind`）。

| kind | 等级 | 触发 | 说明 |
|---|---|---|---|
| `stop` | critical 🔴 | 现价 ≤ 固化止损（迟滞复位） | 破位必走 |
| `support` | critical 🔴 | 现价 ≤ 最近支撑 | 破支撑 |
| `resistance` | warn 🟠 | 现价 ≥ 最近压力 | 上方空间收窄 |
| `chase` | warn 🟠 | 涨幅 ≥ 7% | 追高红线 |
| `drop` | warn 🟠 | 跌幅 ≤ -5% | 急跌提醒 |
| `vol` | info 🟡 | 量比 ≥ 3 | 放量异动 |
| `limitUp` / `limitDown` | info 🟡 | 触及涨跌停价 | 封板 |

保留既有机制：边沿触发 + 迟滞复位；首次进入（无 prevState）按基线不告警；跨入连续竞价传感器补发（auction/pre→am）；启动补发（每 code 当日一次，仅对有有效报价的破位票）；`filterCooldown`；持久化 `prevState` 到 SQLite（`watch_state` 或 settings/quant 表）支持重启恢复与跨日作废。

### 6.4 盘中分时量化与观察信号（新增，独立 category='observe'）

每 tick 增量计算（轻量，纯函数，可单测）：

- **VWAP（分时均价）**：优先 `amount/volume`（注意单位换算沿用直连字段），否则由分时点累计推导；`price vs VWAP`、VWAP 斜率。
- **涨速**：1/3/5 分钟价格变化率（从 `quote_ticks` 内存环形缓冲计算，跨重启从 DB 回填）。
- **日内位置**：`(price - low)/(high - low)`、是否创日内新高/新低（带时间窗）。
- **量能**：量比、估算全天成交额（按时段进度外推）、换手率变化速率。
- **相对强弱**：个股涨幅 vs 上证/创业板涨幅（来自指数快照）。
- **短周期结构**：由 tick/分时聚合 5 分钟 K（或直接使用 `trend` 分时点）→ 复用 `indicators.js` 计算 5 分钟 MACD/KDJ/RSI/MA 状态。
- **日内评分变化**：与日线 `buildSummary` 评分对比（盘中实时价参与在途 bar 的快速近似，标注「盘中估算，非收盘定型」）。

观察信号示例（`level='observe'`，黄色/淡色，不混入 red/orange 告警流）：
- `observe-vwap-reclaim` / `observe-vwap-break`：站上/跌破分时均价；
- `observe-fast-rise` / `observe-fast-drop`：5 分钟涨速超阈值（如 ≥2% / ≤-2%）；
- `observe-day-high-break`：放量创日内新高；
- `observe-5m-golden` / `observe-5m-dead`：5 分钟 MACD/KDJ 金叉死叉（带冷却，仅提示）；
- `observe-rs-strong` / `observe-rs-weak`：相对大盘显著强弱。

设计约束：
- 观察信号按 `(code, kind)` 独立冷却（默认 5–10 分钟），不对每条 tick 刷屏；
- 每条信号消息必须带「观察提示」措辞，不出现「买/卖/加仓/清仓」指令；
- 可在设置中逐项开关；默认展示但不弹出强制告警音（可配置）；写入 `alerts` 表 `category='observe'`，支持筛选/确认。

### 6.5 Tick/告警持久化与推送

- 每 tick：`quotes_latest` upsert（事务）+ `quote_ticks` 批量插入 + 告警入库（自动 id/去重）+ `watch_state` 原子更新（prevState、startupDone、ts）。
- 推送（WS `/ws`）：`quote`（每 tick 批量，按客户端订阅/全量）、`alert`（触发即推）、`status`（数据源/时段/连接/调度状态，约 5s 或变化时）。
- 页面连接后先收 `snapshot`（最新行情、参照位、未确认告警、任务状态），再进入增量推送；断线自动重连（1s→2s→5s→10s 上限）。
- 告警确认/静默通过 REST 写入 DB 并广播 `alert_ack`。

---

## 7. 后台量化调度

### 7.1 调度器设计

- 进程内 1 秒 tick 检查到期任务；任务声明：`{ name, schedule (interval / dailyAt / marketPhase / event), tradingDayOnly, singleFlight, timeoutMs, handler }`。
- 交易时段感知：日间轮询/量化仅在 `am/pm`（及指定 `auction/post`）执行；非交易日/收盘后自动跳过；`daily close` 类任务用「交易日幂等键」保证同日只成功一次（失败可重试）。
- 单飞：同名任务运行中不重复启动；手动触发若在运行返回当前状态或排队标记。
- 失败隔离：每个 job 独立 try/catch，错误写 `job_runs` + 日志 + WS `job` 事件；指数退避重试（有限次）；不拖垮主进程。
- 手动触发：通过 API `POST /api/jobs/:name/run`，前端「立即计算/刷新」按钮使用；记录 `trigger=manual`。
- 启动恢复：服务启动后检查当日归档/收盘任务是否完成（幂等补跑）；恢复 `watch_state`。
- 优雅退出：SIGINT/SIGTERM 停止轮询/调度、等待当前任务收尾（超时强制）、关闭 DB。

### 7.2 任务表（初版）

| 任务 | 触发 | 时段 | 内容 | 落库 |
|---|---|---|---|---|
| `kline_refresh` | 每 60s（可配）/ 事件 | 盘中/盘后 | 自选∪持仓日 K 增量刷新（直连 140 根/Bridge 250 根，自动补当日 bar、剔除在途检查），池变化时按需拉取 | `klines` `kline_meta` |
| `levels_refresh` | 会话启动、每 30 分钟、池变更 | 全时段 | 计算支撑/压力/止损/涨跌停参照位 + `buildSummary` | 内存 + `quant_results(kind=levels)` |
| `quant_technical` | 每 3 分钟（可配）/ K 线刷新后 / 手动 | 盘中 & 盘后 | 个股技术面：指标、形态、支撑压力、六因子评分、信号分级/矛盾、多周期（日+周）过滤；输入 hash 未变跳过 | `quant_results(kind=technical_summary / multi_tf)` |
| `intraday_features` | 每 tick 增量（随轮询） | am/pm | VWAP/涨速/日内位置/量能/相对强弱/5 分钟指标/观察信号 | `quant_results(kind=intraday_features)`、`alerts` |
| `trend_refresh` | 每 60s / 需要时 | 盘中/盘后 | 分时数据缓存（个股详情分时图与 VWAP 基准） | `trend_points` |
| `market_refresh` | 每 5 分钟（可配）/ 手动 | 全时段（优先交易时段） | 大盘情绪（指数+涨跌家数+温度）、成交额、指数趋势 MA20、环境仓位系数 | `market_snapshots(kind=market/index/turnover)` |
| `sectors_refresh` | 每 10 分钟 | 盘中 | 行业/概念板块强弱、资金流排行（热点方向） | `market_snapshots(kind=sectors/fundflow)` |
| `rank_lhb_fundamental` | 每小时或手动/日终 | 盘中/盘后 | 排行、龙虎榜、自选池 F10（低频，按需） | `market_snapshots` / `quant_results` |
| `risk_portfolio` | 每 5 分钟 / 持仓变更 / 手动 | 全时段 | 组合相关性、HHI、波动、ATR%、仓位占比、单笔风险、固化止损破位追踪、连续违规天数、池建议 | `quant_results(kind=portfolio_risk)`、`positions` 违规字段 |
| `daily_close` | 每交易日 15:05 后（幂等，可配 15:05/15:30 重试） | 盘后 | 等价 `ths daily run`：刷新收盘 K/行情 → 全池快照落库 → 回填 3/5 日 outcome → 复盘命中率桶/交叉表 → 自动规则/经验 → 池建议（仅建议，不自动改池，沿用 `--auto` 安全项可配置） | `daily_snapshots` `lessons` |
| `daily_review` | 收盘后或手动 | 盘后 | 复盘统计、命中率、rule 生成 | `quant_results` `lessons` |
| `data_maintenance` | 每日 00:10 / 启动 | 全时段 | 保留期清理、WAL checkpoint、自动备份（最近 N 份） | `data/backups` |
| 手动任务 | 用户触发 | — | `scan`（选股扫描 11 条件 + only-hot）、`backtest`（6 策略 + 止损/滑点/一字板）、`daily replay`、`report export`、`data verify` | `saved_scans` `backtest_results` / 文件导出 |

> 说明：`scan/backtest/replay` 计算耗时且依赖用户输入，保持「按需手动触发 + 结果存储」，不占用定时调度；工作台页面提供表单参数与进度状态。

### 7.3 量化计算流水线

```
行情/K线 (datasource auto)
   │
   ├─▶ core/indicators + patterns + support-resistance
   │        └─▶ core/score + signal → buildSummary (technical_summary)
   │        └─▶ multi-timeframe (day + week) 过滤/共振
   │        └─▶ factor-series → backtest(score/resonance) 按需
   │
   ├─▶ realtime/intraday-features (每 tick) → observe-engine → alerts(observe)
   │        └─▶ watch-engine (硬风控) → alerts(risk)
   │
   ├─▶ portfolio-risk + iron-rules + envPositionFactor → 持仓风控画像/指标
   │
   ├─▶ market-service (market/index/sectors/fundflow/rank/lhb/fundamental)
   │
   └─▶ daily-review (snapshots → outcome → buckets → rules) + replay
```

所有计算函数保持纯函数，输入/输出可序列化，便于单测与复算；`quant_results.bars_hash` 记录输入数据指纹（如 bars 的日期+收盘序列哈希），避免无变化重复计算与重复请求。

---

## 8. HTTP API 与 WebSocket 协议

### 8.1 REST（前缀 `/api`，JSON）

| 分组 | 端点（示例） | 说明 |
|---|---|---|
| 系统 | `GET /api/health` `GET /api/status` | 服务/数据源/时段/连接/调度状态（公开只读，沿用 bridge 风格） |
| 认证 | `POST /api/auth/login` `GET /api/auth/me` | 仅启用局域网 Token 时；默认本机无认证 |
| 设置 | `GET/PATCH /api/settings` | 轮询间隔、阈值、观察信号开关、账户资金、保留期、主题等 |
| 自选 | `GET /api/watchlist` `POST /api/watchlist` `DELETE /api/watchlist/:code` `PATCH /api/watchlist/:code` | 增删改查、分组/标签/排序/启停；名称自动补全 |
| 搜索 | `GET /api/search?q=` | 搜索股票 |
| 行情 | `GET /api/quotes?codes=...` `GET /api/quotes/latest` `GET /api/quote/:code` `GET /api/trend/:code` `GET /api/kline/:code` | 实时/历史；`refresh=1` 强制刷新 |
| 分析 | `GET /api/analyze/:code?period=day` `GET /api/compare?codes=` `GET /api/quant/:code` | 技术分析/摘要/多周期/盘中特征（读缓存结果或触发计算） |
| 市场 | `GET /api/market` `GET /api/index` `GET /api/sectors` `GET /api/fundflow` `GET /api/rank` `GET /api/lhb` `GET /api/fundamental/:code` | 带缓存可选刷新 |
| 告警 | `GET /api/alerts?date=&level=&category=&acked=` `POST /api/alerts/:id/ack` `POST /api/alerts/:id/snooze` `GET /api/alerts/dates` | 时间线、确认、静默；支持 `observe` 过滤 |
| 持仓/风控 | `GET /api/positions` `POST /api/positions` `POST /api/positions/trades`（买/卖）`DELETE /api/positions/:code` `GET /api/trades` `GET /api/portfolio/risk` `GET /api/risk` `POST /api/position/calc` | 台账、止损固化、铁律校验、仓位计算、组合画像 |
| 选股/回测 | `POST /api/scan` `GET /api/scans/saved` `POST /api/backtest` `GET /api/backtests` | 异步任务或同步（带进度/结果） |
| 复盘 | `GET /api/daily/snapshots` `GET /api/daily/review` `GET /api/daily/lessons` `POST /api/daily/lesson` `POST /api/daily/run` `POST /api/daily/replay` `GET /api/daily/rules` | 快照/命中率/经验/手动触发/回放/rules |
| 报告/数据 | `POST /api/reports/export` `GET /api/data/verify` `POST /api/data/backup` | md/html/json 导出与文件下载；校验/备份 |
| 任务 | `GET /api/jobs` `GET /api/jobs/runs` `POST /api/jobs/:name/run` | 调度状态与手动触发 |

API 约定：
- 统一返回 `{ ok: true, data, meta }` 或 `{ ok: false, error: { code, message } }`；沿用安全序列化防 BigInt。
- 写操作校验（代码/整手/T+1/单票 20%/单笔 2% 等铁律：沿用 ths-cli 现有口径，记录为提示或拒绝；`portfolio add` 固化止损）。
- 错误分类沿用现有（Bridge 未启动/token 不匹配/无浏览器连接/业务错误），降级原因写日志而非污染响应。

### 8.2 WebSocket（`ws://host:port/ws`，前端专用）

客户端 → 服务端：
- `{ type: 'hello', token?, subscriptions?: ['quotes','alerts','market','jobs','status'] }`
- `{ type: 'ping' }` → `pong`

服务端 → 客户端：
- `{ type: 'snapshot', data: { quotes, levels, alerts, watchState, market, jobs, status, settings } }`（连接/重连后）
- `{ type: 'quotes', ts, phase, quotes: [...], statusByCode }`（每 tick）
- `{ type: 'alert', alert }` / `{ type: 'alert_ack', id, acked }`
- `{ type: 'observe', signals: [...] }`（可与 alert 合并，category 区分）
- `{ type: 'market', kind, payload }`（大盘/板块/资金流更新）
- `{ type: 'quant', code, kind, payload }`（技术面/盘中量化结果更新）
- `{ type: 'job', job, status, runId, error? }`
- `{ type: 'status', phase, inSession, source, bridgeOnline, pollIntervalMs, lastTickAt, lastError }`

---

## 9. 前端工作台设计（Vue 3 + Vite + ECharts）

### 9.1 全局框架

- 顶部状态栏：市场时段与北京时间、数据源（Bridge 在线/直连降级）、WS 连接状态、轮询暂停/恢复、全局搜索、主题切换（默认 `cn` 红涨绿跌，可切 `intl`）。
- 左侧导航：实时监控、个股详情、告警与复盘、市场情绪、持仓风控、选股扫描、策略回测、设置。
- 状态管理：响应式 store（`stores/quotes.js` `stores/alerts.js` `stores/market.js` `stores/settings.js`），WS 事件更新 store；断线重连后拉取 snapshot/最新接口对账。
- 视觉：深色金融终端风格为主（可切浅色）；涨跌色严格跟随主题；硬风控/观察信号视觉区分（🔴/🟠/🟡 vs 淡蓝/灰「观察」标签）；表格数字等宽对齐。

### 9.2 页面详细

1) **实时监控主屏（核心）**
   - 顶部概览卡：上证/深成/创业板、涨跌家数/市场温度、环境仓位系数、今日告警计数。
   - 主表格：代码/名称/现价/涨跌幅/涨跌额/量比/换手/成交额/距支撑/距压力/距止损/评分/信号分级/状态标签/分时迷你走势；支持排序、过滤（代码/名称/状态/分组）、列显隐、分组 Tab（自选分组/持仓/全部）、行点击打开右侧详情抽屉或跳转个股详情。
   - 实时体验：价格变动闪烁高亮、盘口式色阶、断线/降级 banner、无行情占位、停牌/无成交标记、板块指数标记。
   - 交互：添加/移除自选（搜索联想）、编辑分组/标签、立即刷新、暂停轮询；持仓行显示止损价与破位标。
   - 告警条：最新硬风控告警置顶 toast + 声音（可静音）；观察提示进入侧栏/日志区不打断操作。

2) **个股详情分析页**
   - 头部：股票名称/代码/市场、现价/涨跌/开高低昨收/量额/换手/量比/PE/PB/市值/涨跌停。
   - ECharts 主图：K 线（日/周/月/60分/120分 + 5 分钟盘中）+ MA/BOLL + 成交量；叠加支撑/压力/止损水平线；markPoint 形态；指标副图切换 MACD/KDJ/RSI/成交量；复权切换。
   - 分时图：价格线 + VWAP 均价线 + 成交量柱（可复用 `trend` 数据与缓存）；盘中实时刷新。
   - 量化面板：综合评分仪表/六因子雷达、信号分级与矛盾列表、多周期（日/周）共振矩阵、近期形态、支撑压力位列表、ATR%、ADX/DMI；观察信号时间线。
   - 其他 Tab：资金流/板块归属、F10 财务概况、持仓卡片（若持有：数量/成本/浮盈亏/固化止损/距止损%/风险额/仓位占比/仓位建议）、同池对比、相关新闻/历史快照（复盘 outcome）。
   - 操作：加入/移除自选、添加持仓（建仓自动固化止损/仓位计算）、刷新数据。

3) **告警与复盘中心**
   - 告警时间线：按日期/等级/类别（硬风控/观察）/代码/确认状态筛选；每条显示时间、股票、kind、消息、价格快照、确认/静默按钮；批量确认；分页/加载更多。
   - 当日摘要：各类告警计数、破止损持仓列表、违规连续天数。
   - 复盘区：每日快照列表（日期/股票/评分/信号/outcome 3日/5日）；命中率统计（特征桶、交叉表、环境×信号）、自动规则、经验教训（手动新增/编辑）、池建议（查看/确认应用）、历史回放（run replay 表单与进度）、报告导出（md/html/json 下载）。
   - 通知：Web Notification（首次请求权限）+ 声音开关；仅在页面打开时生效（按用户选择）。

4) **市场情绪与持仓风控**
   - 市场页：三大指数 + 科创指数趋势（MA20/支撑压力/近5日）、涨跌家数/温度仪表、大盘成交额走势、板块强弱热力图/排行（行业/概念，切换涨跌幅/净流入/成交额）、资金流排行、龙虎榜、排行榜（涨跌幅/技术形态）。
   - 持仓页：持仓表格（代码/名称/数量/成本/现价/浮盈亏/已实现/固化止损/距止损/仓位占比/单笔风险/违规天数）、汇总卡片（总市值/总盈亏/仓位/环境系数/建议仓位上限）、交易流水与买卖表单（整手/T+1/费用/铁律提示）、组合风险画像（相关矩阵热力图、有效独立标的、HHI、组合波动、单票 ATR%、超 20% 与高相关对提示）。
   - 仓位计算器：输入代码/风险额/止损/目标/资金 → 建议股数与盈亏比 + 环境系数修正。

5) **选股扫描 / 策略回测 / 设置**
   - 扫描：池选择（自选/代码/关键词搜索建池）、11 条件多选与参数、最低评分、only-hot 门控、结果表格（评分/信号/形态/支撑压力/命中原因）可加自选；保存扫描预设。
   - 回测：代码、策略（ma-cross/rsi/macd/score/resonance/buy-hold）、参数、ATR 止损/滑点/一字板约束；结果展示收益/回撤/胜率/盈亏比/夏普、权益曲线与回撤图（ECharts）、交易明细；可导出报告。
   - 设置：轮询间隔、告警阈值/冷却、观察信号开关、账户资金、数据保留、主题、局域网监听/Token、数据校验/备份/旧数据导入、任务运行记录。

---

## 10. 配置设计（`config.example.json` 草案）

```json
{
  "server": {
    "host": "127.0.0.1",
    "port": 19500,
    "lanEnabled": false,
    "authToken": "",
    "wsHeartbeatMs": 15000
  },
  "bridge": {
    "host": "127.0.0.1",
    "port": 19429,
    "token": "",
    "requestTimeout": 30000
  },
  "dataSource": {
    "strategy": "auto",
    "timeoutMs": 10000,
    "maxConcurrency": 4,
    "scanDelayMs": 500
  },
  "realtime": {
    "pollIntervalMs": 5000,
    "levelsRefreshMs": 1800000,
    "alertRules": { "chasePct": 7, "dropPct": -5, "volRatio": 3, "cooldownSec": 300 },
    "observeEnabled": true,
    "observeRules": { "fastRisePct5m": 2, "fastDropPct5m": -2, "cooldownSec": 600 }
  },
  "scheduler": {
    "klineRefreshSec": 60,
    "technicalSec": 180,
    "marketRefreshSec": 300,
    "sectorsRefreshSec": 600,
    "riskSec": 300,
    "dailyCloseTime": "15:05"
  },
  "cache": {
    "ttlMinutes": { "day": 10, "week": 30, "month": 60, "quarter": 60, "60min": 1, "120min": 1 }
  },
  "score": {
    "weights": { "trend": 0.25, "momentum": 0.20, "volume": 0.15, "swing": 0.15, "risk": 0.10, "pattern": 0.15 }
  },
  "account": { "capital": 0 },
  "retention": { "ticksDays": 30, "trendDays": 60, "alertsDays": 180, "jobRunsDays": 30 }
}
```

运行时可变项（阈值、轮询间隔、观察开关、账户资金、保留期等）由 `settings` 表覆盖 config 默认值并在前端设置页修改；端口/监听地址/Token/Bridge 配置保留在 `config.json`（重启生效）。

---

## 11. 安全、部署与运维

- **默认本机**：`server.host=127.0.0.1`，无登录；静态页面与 API 同源；CORS 默认不开启跨源（除本地开发 Vite 端口）。
- **局域网模式**：`lanEnabled=true` 强制配置 `authToken`；未携带 token 的 API/WS 返回 401；前端登录页输入 token 存 `sessionStorage`/HttpOnly Cookie；WS 握手校验 token；仍不提供多用户与券商账户功能。
- **防注入/输入校验**：所有 code/period/strategy/criteria 白名单校验；搜索关键词转义（沿用 `escapeExpression` 仅用于 Bridge 表达式并严格参数化）；静态资源防路径穿越。
- **进程管理**：`npm start` / `scripts/start.sh`；提供 systemd unit 示例（重启策略、日志）；Bridge Server 独立进程/systemd 或 `scripts/bridge.sh`；健康检查 `/api/health` + `/api/status`；启动自检（DB 可写、Bridge 可达性、数据导入状态）写入日志与状态栏。
- **日志**：`data/logs/workbench.log`（结构化 JSON 行，按日轮转，保留 30 天）；关键操作（API 失败、降级、任务错误、告警）记 `audit_log`/`job_runs`。
- **备份/恢复**：每日自动备份 DB 到 `data/backups/workbench-YYYYMMDD.db`（保留 N 份），提供 API/脚本手动备份与 `data verify`。
- **构建**：`npm run build:web` 生成 `web/dist`；开发 `npm run dev`（Vite dev server proxy `/api` `/ws` 到 19500）。生产单服务直接托管静态产物。

---

## 12. 测试与验收

### 12.1 测试迁移与新增

- 迁入并保持通过：ths-cli 原纯函数/解析器/数据源/夹具用例（indicators、patterns、score、signal、support-resistance、backtest、scanner、position、portfolio、portfolio-risk、iron-rules、daily-review、replay、watch-engine、trading-hours、parsers、data-source、index-kline、report 等）；去掉 CLI/TUI/render 相关用例或改为服务层测试。
- 新增：
  - SQLite 层：schema 迁移、legacy 导入（state.json/trades.jsonl/realtime JSONL/daily snapshots）、事务与保留期清理、并发读写（单进程事务）。
  - 实时引擎：poller 退避/降级/暂停/时段跳过；watch_state 持久化恢复；告警冷却/启动补发/跨日作废；intraday features 纯函数（VWAP/涨速/日内位置/相对强弱/5 分钟指标）与观察信号冷却。
  - 调度：交易时段门控、单飞、失败隔离、daily close 幂等、手动触发、重启恢复。
  - API/WS 集成：核心路由 CRUD/校验；WS snapshot + 推送 + 重连；局域网 token 认证。
  - 前端：关键 store/WS 消息处理与组件渲染（Vitest + @vue/test-utils 可选），至少覆盖实时表格式化、告警展示、设置表单。
- 数值一致性回归：用相同 fixture 比较迁移后 `core` 输出与 ths-cli 原输出（评分/指标/回测/风控）。

### 12.2 验收标准（按阶段）

- **迁移完成**：Bridge Server + 油猴脚本原样可用；数据源 auto（bridge→direct）在 Bridge 停止时仍可取行情/K 线（直连限制按原口径提示）。
- **实时监控**：交易时段 5s 刷新，自选∪持仓全量覆盖；破固化止损/支撑/压力/涨跌停/涨幅7%/急跌5%/量比3 正确边沿告警且不刷屏；重启恢复状态且启动补发一次；页面实时显示并弹窗/声音。
- **盘中量化**：观察信号按开关产生、可查可确认、不与硬风控混淆；VWAP/涨速等特征可见。
- **后台量化**：技术面/评分/信号按计划更新；风险画像、市场环境、板块资金流定时更新；15:05 后日终快照/复盘幂等落库。
- **任务可观测**：设置页可看任务运行记录、最近错误、手动触发结果。
- **数据**：旧数据可导入；重启数据不丢；备份/校验可用；保留期清理生效。
- **局域网**：开启后带 Token 可从手机/另一设备访问只读/完整页面（响应式可用）；关闭时仅 127.0.0.1 可访问。

---

## 13. 分期实施路线

> 用户确认「功能越丰富越好，可以先定计划，慢慢实现」。按依赖顺序分 6 期，每期可独立验收。

| 阶段 | 主题 | 内容 | 产出 |
|---|---|---|---|
| **P0 基座迁入** | 仓库骨架 + 核心迁入 | 建立目录；复制 ths-cli 全量源码/测试/脚本/油猴；拆分 `src/core`、`src/datasource`、`src/bridge`；保留 Bridge Server 独立可用；配置模板；迁移纯函数测试通过 | 可运行的 Bridge + 核心计算库 + 测试基线 |
| **P1 数据与服务底座** | SQLite + 服务层 | SQLite schema/migrations/WAL/legacy 导入；repositories；将 `commands/*` 逻辑抽成 services；数据源客户端（市场/板块/资金流/排行/龙虎榜/F10/指数）；调度器框架 + job_runs；基础 REST（health/status/watchlist/positions/quotes/kline/analyze/market） | 后端 API 可用，服务测试通过 |
| **P1.5 UI 基础层** | 设计系统 + 图表底座 | 按 `UI_DESIGN.md` 落地设计 Token（单一来源生成 CSS + ECharts 主题）、字体图标、基础原语、App Shell（顶栏/侧栏/MarketStrip/命令面板/热键）、DataTable（虚拟滚动/排序/列设置）、Sparkline、`useEChart` 与 K 线/分时图基础版、深浅/色盲主题、视觉回归脚手架 | 设计系统与图表规范可复用，页面状态基线就绪 |
| **P2 实时监控 MVP** | Poller + 告警 + Web | QuotePoller（时段/退避/降级/暂停）；watch_state 持久化；硬风控告警（迁移 watch-engine）+ 告警入库/冷却/启动补发/确认；WS 推送 + 事件总线；Vue 监控主屏（完整状态矩阵）+ 自选/持仓基础管理 + 页面内提醒 | 浏览器实时盯盘可用 |
| **P3 量化后台** | 量化任务 + 盘中特征 | 技术面定时计算（多周期/评分/信号/形态/SR）；盘中分时特征 + 观察信号引擎 + 观察规则开关；市场/指数/板块/资金流定时刷新；组合风控计算与固化止损追踪；任务管理 API/设置页 | 后台持续产出量化结果并实时可见 |
| **P4 完整页面** | 详情/告警复盘/市场风控 | 个股详情页（ECharts K 线/分时/指标/评分雷达/持仓卡）；告警与复盘中心（时间线/确认/快照/命中率/经验/规则/replay/报告导出）；市场情绪与板块资金流页；持仓风控页（组合画像/交易台账/仓位计算器）；设置页完整化 | 工作台功能完整 |
| **P5 选股回测与打磨** | 扫描/回测/运维 | 选股扫描页 + 保存预设；回测页（6 策略 + 参数/止损/滑点/一字板 + 权益曲线）；对比视图；局域网认证；数据校验/备份/导入 UI；保留期与自动备份；systemd/文档；性能与故障注入测试 | 可长期自托管运行 |

---

## 14. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| 同花顺 WAF/限流（高频轮询/批量扫描） | 行情失败、IP 受限 | 默认 5s 分层节奏；数据源全局限流/并发 ≤4；扫描延迟；失败指数退避；优先走 Bridge 批量；必要时降频配置 |
| 仅靠浏览器 Bridge（板块指数/120min/quarter/部分接口） | Bridge 离线时功能降级 | 直连降级覆盖个股/ETF 行情、日/周/月/60 分 K、分时；页面状态栏明示降级与限制；自动重连 Bridge |
| node:sqlite 使用/兼容 | 运行时告警/行为差异 | Node ≥22.5 内置；封装单一 `store/db.js`；WAL + prepared statements；测试覆盖事务/迁移；如需可替换 driver 接口 |
| 实时 tick 长期增长 | DB 膨胀 | 保留期清理 + 索引；按需降采样；WAL checkpoint/VACUUM；备份轮转 |
| 量化计算耗时/阻塞事件循环 | 轮询延迟、页面卡顿 | 纯函数计算分批/按 hash 跳过；长任务（scan/backtest）限并发分片 yield；监控事件循环延迟；后续可拆 worker_threads |
| 交易时段/节假日判定 | 非交易日误报/误跑 | 沿用北京时区 + 冻结抑制；关键日终任务用数据日幂等键；后续可选接入交易日历数据 |
| 数值口径漂移 | 信号/回测结论变化 | core 原样迁入 + fixture 回归对比；schema 显式字段；变更需测试对照 |
| 多端访问安全 | 局域网暴露行情/持仓 | 默认 127.0.0.1；LAN 模式强制 Token + WS 握手校验；不提供下单权限 |
| 旧数据不兼容 | 迁移丢数据 | legacy-import 幂等试跑 + 原文件备份；导入报告（条数/失败项）；verify 接口 |

---

## 15. 不做清单（明确边界）

- 不做自动下单、券商接口对接、模拟成交自动执行。
- 不做外部通知通道（钉钉/飞书/Bark/邮件等）——本期只做页面内实时提醒；后续可扩展 Webhook 适配器。
- 不做多用户/权限体系与云端部署（局域网单用户 Token 仅用于访问保护）。
- 不做 Level2、逐笔成交、秒级高频历史存储（受数据源限制）。
- 不接入付费/多数据源，不做与 ths-cli「单一可信源」原则相悖的数据混用。
- 观察信号不升级为买卖指令；不自动修改自选池（池建议仍需用户确认应用）。

---

## 16. 初版实施顺序建议（若立即开工）

1. P0：建目录、迁入 ths-cli、拆 `src/core` `src/datasource` `src/bridge`，跑通迁移测试与 Bridge。
2. P1：SQLite schema + legacy import + 基础 services + 调度框架 + 基础 REST。
3. P2：Poller + watch-engine 告警 + WS + Vue 实时主屏（先可用再看盘）。
4. P3：技术面/盘中特征/风控/市场定时任务 + 观察信号。
5. P4–P5：详情/复盘/市场/持仓/扫描/回测页面与运维打磨。

> 每阶段完成后以「可启动、可验收、测试绿」为准，避免一次性大改导致迁移口径丢失。
