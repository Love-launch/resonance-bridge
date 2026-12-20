#!/usr/bin/env bash
#
# 本地一键启动（免费，无外部依赖）：
#   构建共享包 → 起权威服务端(8787) → 起 Vite(5173) → Ctrl-C 一起退出。
#
# 用法：
#   ./scripts/dev.sh
#   PORT=9000 ./scripts/dev.sh        # 换服务端端口
#   RB_DB=./dev.sqlite ./scripts/dev.sh   # 事件落盘（默认纯内存，事件不保留）
#
# 具体步骤与临时隧道（cloudflared）说明见 docs/deployment.md §9。
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

command -v pnpm >/dev/null 2>&1 || {
  echo "[dev] 需要 pnpm 10（packageManager 已锁定版本）：https://pnpm.io/installation" >&2
  exit 1
}

if [ ! -d node_modules ]; then
  echo "[dev] 首次运行，安装依赖（--frozen-lockfile，不改锁文件）"
  pnpm install --frozen-lockfile
fi

echo "[dev] 构建共享包（protocol / engine / content / testkit）"
pnpm build >/dev/null

port="${PORT:-8787}"

# 每个后台任务单独一个进程组，退出时整组一起收掉，避免残留端口占用
set -m

echo "[dev] 权威服务端 http://localhost:${port} （WebSocket: /ws）"
PORT="$port" pnpm --filter @rb/server start &
server_pid=$!

echo "[dev] 客户端     http://localhost:5173"
pnpm --filter @rb/web dev --port 5173 --strictPort &
web_pid=$!

cleanup() {
  trap - INT TERM EXIT
  kill -TERM "-${server_pid}" "-${web_pid}" 2>/dev/null || true
  wait 2>/dev/null || true
  echo "[dev] 已停止"
}
trap cleanup INT TERM EXIT

echo "[dev] 打开 http://localhost:5173 ，Ctrl-C 结束"

wait
