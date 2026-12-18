#!/usr/bin/env bash
# 兼容旧入口：统一委托到项目根 ./start.sh（一键启动整个服务栈）
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
exec "$ROOT/start.sh" "$@"
