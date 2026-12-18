#!/usr/bin/env bash
# ============================================================================
# thsWorkbench 一键启动脚本
#
# 用法:
#   ./start.sh              一键启动（默认：检查环境 → 安装依赖 → 构建前端 → 启动 Bridge → 启动 Workbench）
#   ./start.sh start        同上
#   ./start.sh stop         停止 Workbench 与 Bridge Server
#   ./start.sh restart      重启整个服务栈
#   ./start.sh status       查看服务状态（含油猴连接数、监控池、token 一致性）
#   ./start.sh logs         实时跟随日志
#   ./start.sh build        强制重新构建前端
#   ./start.sh doctor       运行环境排障检查
#   ./start.sh open         在浏览器打开工作台（或无桌面环境时打印地址）
#
# 环境变量（可选）:
#   THS_WORKBENCH_CONFIG   指定配置文件路径（默认 ./config.json）
#   NO_BUILD=1             跳过前端构建检查
#   NO_INSTALL=1           跳过依赖安装检查
# ============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$SCRIPT_DIR"
cd "$ROOT"

PID_FILE_WB="$ROOT/.workbench.pid"
PID_FILE_BRIDGE="$ROOT/.bridge.pid"
LOG_DIR="$ROOT/logs"
WB_STDOUT_LOG="$LOG_DIR/workbench-stdout.log"
BRIDGE_LOG="$LOG_DIR/bridge-server.log"
CONFIG_FILE="${THS_WORKBENCH_CONFIG:-$ROOT/config.json}"

if [[ -t 1 ]]; then
  C_RESET=$'\033[0m'; C_DIM=$'\033[2m'; C_BOLD=$'\033[1m'
  C_GREEN=$'\033[32m'; C_RED=$'\033[31m'; C_YELLOW=$'\033[33m'; C_CYAN=$'\033[36m'
else
  C_RESET=''; C_DIM=''; C_BOLD=''; C_GREEN=''; C_RED=''; C_YELLOW=''; C_CYAN=''
fi
info() { echo "${C_CYAN}[workbench]${C_RESET} $*"; }
ok()   { echo "  ${C_GREEN}✓${C_RESET} $*"; }
warn() { echo "  ${C_YELLOW}⚠${C_RESET} $*"; }
err()  { echo "  ${C_RED}✗${C_RESET} $*" >&2; }

# ── 读取配置（不依赖 jq） ──────────────────────────────────────────────
load_config() {
  mkdir -p "$(dirname "$CONFIG_FILE")"
  if [[ ! -f "$CONFIG_FILE" ]]; then
    if [[ -f "$ROOT/config.example.json" ]]; then
      cp "$ROOT/config.example.json" "$CONFIG_FILE"
      chmod 600 "$CONFIG_FILE" 2>/dev/null || true
      info "未找到 config.json，已从 config.example.json 生成"
    else
      err "缺少 config.example.json 与 config.json"
      exit 1
    fi
  fi
  # 首次补齐 bridge token / 校验配置合法性（loadConfig 内部会写回）
  node -e "require('./src/config').loadConfig({ path: process.env.THS_WORKBENCH_CONFIG || undefined })" \
    >/dev/null 2>"$ROOT/.config-check.err" || { cat "$ROOT/.config-check.err" >&2; rm -f "$ROOT/.config-check.err"; exit 1; }
  if [[ -s "$ROOT/.config-check.err" ]]; then
    cat "$ROOT/.config-check.err"
  fi
  rm -f "$ROOT/.config-check.err"

  SERVER_HOST=$(node -e "const c=require(process.env.CFG); console.log(c.server?.host||'127.0.0.1')" )
  SERVER_PORT=$(node -e "const c=require(process.env.CFG); console.log(c.server?.port ?? 19500)")
  BRIDGE_HOST=$(node -e "const c=require(process.env.CFG); console.log(c.bridge?.host||'127.0.0.1')")
  BRIDGE_PORT=$(node -e "const c=require(process.env.CFG); console.log(c.bridge?.port ?? 19429)")
  AUTH_REQUIRED=$(node -e "const c=require(process.env.CFG); const h=String(c.server?.host||'127.0.0.1'); console.log((c.server?.lanEnabled || !['127.0.0.1','localhost','::1'].includes(h)) ? '1':'0')")

  # 探测地址：0.0.0.0 / :: 时使用回环地址
  WB_PROBE_HOST="$SERVER_HOST"; [[ "$SERVER_HOST" == "0.0.0.0" || "$SERVER_HOST" == "::" || "$SERVER_HOST" == "[::]" ]] && WB_PROBE_HOST="127.0.0.1"
  BR_PROBE_HOST="$BRIDGE_HOST"; [[ "$BRIDGE_HOST" == "0.0.0.0" || "$BRIDGE_HOST" == "::" ]] && BR_PROBE_HOST="127.0.0.1"
  WB_URL="http://${WB_PROBE_HOST}:${SERVER_PORT}"
  BR_URL="http://${BR_PROBE_HOST}:${BRIDGE_PORT}"
}
export CFG="$CONFIG_FILE"
load_config

# ── HTTP 探测 ────────────────────────────────────────────────────────────
http_code() {
  local url="$1"
  if command -v curl >/dev/null 2>&1; then
    curl -s -o /dev/null -w "%{http_code}" --max-time 2 "$url" 2>/dev/null || true
  else
    node -e "
      fetch(process.argv[1], { signal: AbortSignal.timeout(1500) })
        .then(r => console.log(r.status)).catch(() => console.log('000'));
    " "$url" 2>/dev/null || echo "000"
  fi
}
wb_online()  { [[ "$(http_code "${WB_URL}/api/health")" == "200" ]]; }
br_online()  { [[ "$(http_code "${BR_URL}/api/health")" == "200" ]]; }

pid_alive() { [[ -n "${1:-}" ]] && kill -0 "$1" 2>/dev/null; }
pid_matches() { # pid, expected-substring
  local pid="$1" pat="$2"
  [[ -r "/proc/$pid/cmdline" ]] && tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null | grep -q "$pat"
}

# ── 环境检查 ────────────────────────────────────────────────────────────
check_node() {
  if ! command -v node >/dev/null 2>&1; then
    err "未找到 node，请安装 Node.js ≥ 22.5"
    exit 1
  fi
  local okv
  okv=$(node -e "const [a,b]=process.versions.node.split('.').map(Number); console.log((a>22||(a===22&&b>=5))?1:0)")
  if [[ "$okv" != "1" ]]; then
    err "Node.js 版本过低（当前 $(node -v)），需要 ≥ 22.5（依赖内置 node:sqlite）"
    exit 1
  fi
  ok "Node.js $(node -v)"
}

ensure_deps() {
  if [[ "${NO_INSTALL:-0}" == "1" ]]; then
    ok "跳过依赖安装检查（NO_INSTALL=1）"
    return 0
  fi
  local need=0
  for p in node_modules/ws node_modules/vue node_modules/vite node_modules/echarts node_modules/vitest; do
    [[ -d "$ROOT/$p" ]] || need=1
  done
  if [[ -f "$ROOT/package.json" && -f "$ROOT/package-lock.json" && -f "$ROOT/node_modules/.package-lock.json" ]]; then
    if [[ "$ROOT/package.json" -nt "$ROOT/node_modules/.package-lock.json" || "$ROOT/package-lock.json" -nt "$ROOT/node_modules/.package-lock.json" ]]; then
      need=1
    fi
  fi
  if [[ $need -eq 1 ]]; then
    info "安装/更新依赖（npm install）…"
    npm install --no-audit --no-fund
    ok "依赖安装完成"
  else
    ok "依赖已就绪"
  fi
}

ensure_build() {
  if [[ "${NO_BUILD:-0}" == "1" ]]; then
    ok "跳过前端构建（NO_BUILD=1）"
    return 0
  fi
  local dist="$ROOT/web/dist/index.html"
  local need=0
  [[ -f "$dist" ]] || need=1
  if [[ -f "$dist" && $need -eq 0 ]]; then
    if find "$ROOT/web/src" "$ROOT/web/index.html" "$ROOT/web/vite.config.ts" -type f -newer "$dist" -print -quit 2>/dev/null | grep -q .; then
      need=1
    fi
  fi
  if [[ $need -eq 1 ]]; then
    info "构建前端（npm run build:web）…"
    npm run build:web >/dev/null
    ok "前端构建完成（web/dist）"
  else
    ok "前端构建产物已是最新"
  fi
}

# ── 启动 Bridge Server ──────────────────────────────────────────────────
start_bridge() {
  if br_online; then
    ok "Bridge Server 已在线：${BR_URL}"
    return 0
  fi
  mkdir -p "$LOG_DIR"
  # 清理残留 PID
  if [[ -f "$PID_FILE_BRIDGE" ]]; then
    local old_pid; old_pid=$(cat "$PID_FILE_BRIDGE" 2>/dev/null || true)
    if pid_alive "$old_pid" && ! pid_matches "$old_pid" "bridge-server.js"; then
      rm -f "$PID_FILE_BRIDGE"
    elif pid_alive "$old_pid"; then
      warn "发现残留 Bridge 进程 (pid=$old_pid) 但未响应，先停止"
      kill "$old_pid" 2>/dev/null || true
      sleep 1
      kill -9 "$old_pid" 2>/dev/null || true
      rm -f "$PID_FILE_BRIDGE"
    else
      rm -f "$PID_FILE_BRIDGE"
    fi
  fi
  info "启动 Bridge Server（端口 ${BRIDGE_PORT}）…"
  setsid nohup node "$ROOT/bridge-server.js" >>"$BRIDGE_LOG" 2>&1 < /dev/null &
  local pid=$!
  echo "$pid" > "$PID_FILE_BRIDGE"
  local i=0
  while (( i < 40 )); do
    sleep 0.25
    if br_online; then
      ok "Bridge Server 已启动（pid=$pid）"
      return 0
    fi
    if ! pid_alive "$pid"; then
      err "Bridge Server 启动失败，最近日志："
      tail -n 20 "$BRIDGE_LOG" >&2 || true
      rm -f "$PID_FILE_BRIDGE"
      return 1
    fi
    i=$((i + 1))
  done
  err "Bridge Server 启动超时，日志：$BRIDGE_LOG"
  tail -n 20 "$BRIDGE_LOG" >&2 || true
  return 1
}

# ── 启动 Workbench ──────────────────────────────────────────────────────
start_workbench() {
  if wb_online; then
    ok "Workbench 已在线：${WB_URL}"
    return 0
  fi
  mkdir -p "$LOG_DIR"
  if [[ -f "$PID_FILE_WB" ]]; then
    local old_pid; old_pid=$(cat "$PID_FILE_WB" 2>/dev/null || true)
    if pid_alive "$old_pid" && ! pid_matches "$old_pid" "workbench.js"; then
      rm -f "$PID_FILE_WB"
    elif pid_alive "$old_pid"; then
      warn "发现残留 Workbench 进程 (pid=$old_pid) 但未响应，先停止"
      kill "$old_pid" 2>/dev/null || true
      sleep 1
      kill -9 "$old_pid" 2>/dev/null || true
      rm -f "$PID_FILE_WB"
    else
      rm -f "$PID_FILE_WB"
    fi
  fi
  info "启动 Workbench（端口 ${SERVER_PORT}）…"
  setsid nohup env NODE_ENV=production node "$ROOT/workbench.js" >>"$WB_STDOUT_LOG" 2>&1 < /dev/null &
  local pid=$!
  echo "$pid" > "$PID_FILE_WB"
  local i=0
  while (( i < 60 )); do
    sleep 0.25
    if wb_online; then
      ok "Workbench 已启动（pid=$pid）"
      return 0
    fi
    if ! pid_alive "$pid"; then
      err "Workbench 启动失败，最近日志："
      tail -n 25 "$WB_STDOUT_LOG" >&2 || true
      rm -f "$PID_FILE_WB"
      return 1
    fi
    i=$((i + 1))
  done
  err "Workbench 启动超时，日志：$WB_STDOUT_LOG"
  tail -n 25 "$WB_STDOUT_LOG" >&2 || true
  return 1
}

# ── 停止 ────────────────────────────────────────────────────────────────
stop_pid_file() {
  local file="$1" pat="$2" name="$3"
  local pid=""
  [[ -f "$file" ]] && pid=$(cat "$file" 2>/dev/null || true)
  if pid_alive "$pid" && pid_matches "$pid" "$pat"; then
    kill "$pid" 2>/dev/null || true
    local i=0
    while (( i < 20 )) && pid_alive "$pid"; do sleep 0.1; i=$((i+1)); done
    pid_alive "$pid" && kill -9 "$pid" 2>/dev/null || true
    ok "已停止 $name（pid=$pid）"
  fi
  rm -f "$file"
}
stop_all() {
  info "停止 Workbench 与 Bridge Server…"
  stop_pid_file "$PID_FILE_WB" "workbench.js" "Workbench"
  # 兜底：清理未写 PID 的残留进程（仅匹配本项目绝对路径）
  pkill -f "node $ROOT/workbench.js" 2>/dev/null || true
  stop_pid_file "$PID_FILE_BRIDGE" "bridge-server.js" "Bridge Server"
  pkill -f "node $ROOT/bridge-server.js" 2>/dev/null || true
  ok "全部已停止"
}

# ── 状态 ────────────────────────────────────────────────────────────────
show_status() {
  echo "${C_BOLD}thsWorkbench 状态${C_RESET}"
  local wb=0 br=0
  wb_online && wb=1
  br_online && br=1
  if [[ $wb -eq 1 ]]; then
    echo "  ${C_GREEN}●${C_RESET} Workbench   在线  ${WB_URL}"
  else
    echo "  ${C_RED}●${C_RESET} Workbench   离线"
  fi
  if [[ $br -eq 1 ]]; then
    echo "  ${C_GREEN}●${C_RESET} Bridge      在线  ${BR_URL}"
  else
    echo "  ${C_RED}●${C_RESET} Bridge      离线"
  fi
  local token_sync
  token_sync=$(node -e "
    const fs=require('fs');
    try {
      const c=JSON.parse(fs.readFileSync(process.env.CFG,'utf8'));
      const s=fs.readFileSync('scripts/tonghuashun.user.js','utf8');
      const m=s.match(/token:\s*'([^']+)'/);
      const eq = m && c.bridge && c.bridge.token === m[1];
      console.log(eq ? '一致' : '不一致');
    } catch(e) { console.log('未知'); }
  ")
  echo "  ${C_DIM}配置${C_RESET}       ${CONFIG_FILE}"
  echo "  ${C_DIM}Token${C_RESET}      config.json ↔ 油猴脚本：${token_sync}"
  echo "  ${C_DIM}认证${C_RESET}       $([[ "$AUTH_REQUIRED" == "1" ]] && echo "已启用（局域网/非本机，需 Token）" || echo "未启用（仅本机）")"
  if [[ $br -eq 1 ]]; then
    local conn_info
    conn_info=$(node -e "
      (async()=>{
        try {
          const r=await fetch(process.argv[1]+'/api/status',{signal:AbortSignal.timeout(1500)});
          const d=await r.json();
          const total=d.totalConnections ?? 0;
          console.log('连接数 ' + total + (total ? '（油猴已连接）' : '（等待油猴页面刷新）'));
        } catch(e){ console.log('未知'); }
      })();
    " "$BR_URL" 2>/dev/null || echo "未知")
    echo "  ${C_DIM}Bridge${C_RESET}     ${conn_info}"
  fi
  if [[ $wb -eq 1 ]]; then
    local wb_info
    wb_info=$(node -e "
      (async()=>{
        try {
          const r=await fetch(process.argv[1]+'/api/status',{signal:AbortSignal.timeout(1500)});
          const d=(await r.json()).data || {};
          const w=d.watch || {};
          const clock=d.clock || {};
          console.log('时段 ' + (clock.label||'-') + ' · 监控池 ' + (w.poolSize??'-') + ' 只 · 参照位 ' + (w.levelsCount??'-') + ' · 数据源 ' + (d.dataSource?.lastSource || '-'));
        } catch(e){ console.log('未知'); }
      })();
    " "$WB_URL" 2>/dev/null || echo "未知")
    echo "  ${C_DIM}Workbench${C_RESET}  ${wb_info}"
  fi
  echo "  ${C_DIM}日志${C_RESET}       workbench: $WB_STDOUT_LOG / data/logs/workbench.log · bridge: $BRIDGE_LOG"
}

open_browser() {
  local url="$WB_URL"
  if [[ "$AUTH_REQUIRED" == "1" ]]; then
    warn "已启用访问 Token：首次打开请使用 config.json 的 server.authToken"
  fi
  if command -v xdg-open >/dev/null 2>&1 && [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then
    xdg-open "$url" >/dev/null 2>&1 &
    ok "已在浏览器打开 ${url}"
  elif command -v open >/dev/null 2>&1; then
    open "$url" >/dev/null 2>&1 || true
    ok "已在浏览器打开 ${url}"
  else
    info "请在浏览器打开：${url}"
  fi
}

cmd_start() {
  echo "${C_BOLD}正在启动 thsWorkbench…${C_RESET}"
  check_node
  ensure_deps
  ensure_build
  start_bridge
  start_workbench
  echo ""
  show_status
  echo ""
  info "工作台地址：${WB_URL}"
  if [[ "$AUTH_REQUIRED" == "1" ]]; then
    info "访问认证：已启用，Token 在 ${CONFIG_FILE} 的 server.authToken"
  fi
  info "油猴脚本：请确保浏览器已安装 scripts/tonghuashun.user.js 并打开任一 10jqka.com.cn 页面（未连接时工作台自动降级直连）"
  info "常用命令：./start.sh status | logs | restart | stop | open"
  # 仅在显式 --open 时打开浏览器
  if [[ "${1:-}" == "--open" ]]; then open_browser; fi
}

cmd_logs() {
  local files=()
  [[ -f "$WB_STDOUT_LOG" ]] && files+=("$WB_STDOUT_LOG")
  [[ -f "$ROOT/data/logs/workbench.log" ]] && files+=("$ROOT/data/logs/workbench.log")
  [[ -f "$BRIDGE_LOG" ]] && files+=("$BRIDGE_LOG")
  if [[ ${#files[@]} -eq 0 ]]; then
    info "暂无可查看的日志文件"
    exit 0
  fi
  info "实时日志（Ctrl+C 退出）：${files[*]}"
  tail -n 60 -F "${files[@]}"
}

cmd_build() {
  check_node
  ensure_deps
  info "强制构建前端…"
  npm run build:web
  ok "前端构建完成"
}

cmd_doctor() {
  if [[ -x "$ROOT/scripts/doctor.sh" ]]; then
    "$ROOT/scripts/doctor.sh" "$@" || true
  else
    err "scripts/doctor.sh 不存在"
    exit 1
  fi
}

ACTION="${1:-start}"
case "$ACTION" in
  start|--open) shift || true; cmd_start "$@" ;;
  stop) stop_all ;;
  restart) stop_all; echo ""; cmd_start ;;
  status) show_status ;;
  logs) cmd_logs ;;
  build) cmd_build ;;
  doctor) shift || true; cmd_doctor "$@" ;;
  open) open_browser ;;
  --help|-h|help)
    sed -n '2,25p' "$0" | sed 's/^# \{0,1\}//'
    ;;
  *) err "未知命令: $ACTION"; echo "用法: ./start.sh [start|stop|restart|status|logs|build|doctor|open]"; exit 2 ;;
esac
