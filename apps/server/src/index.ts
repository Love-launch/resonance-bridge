/**
 * 服务端入口。
 *
 * 环境变量：
 * - `PORT`          监听端口，默认 8787
 * - `RB_DB`         SQLite 文件路径；不设置则用内存存储（事件不落盘）
 * - `RB_STATIC_DIR` 前端构建产物目录；设置后由本进程同源托管（不设则只提供 API 与 /ws）
 * - `RB_ROOM_TTL_MS` 空闲房间存活时间，默认 30 分钟
 * - `RB_SWEEP_MS`   回收扫描间隔，默认 60 秒
 * - `AI_ENGINE`     陪练引擎，默认 `rule`（零费用）；`hosted` 未接入，AI 房间会被拒
 *
 * 不读取任何模型/云服务密钥：AI 陪练默认走规则引擎（见 services/ai）。
 */

import { createCompanion, resolveEngine } from "@rb/ai";
import { DEFAULT_ROOM_TTL_MS, GameServer } from "./core.js";
import { createHttpServer } from "./http.js";
import { MemoryStore, openSqliteStore } from "./store.js";

function positiveNumber(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const port = Number(process.env.PORT ?? 8787);
const dbPath = process.env.RB_DB;
const roomTtlMs = positiveNumber(process.env.RB_ROOM_TTL_MS, DEFAULT_ROOM_TTL_MS);
const sweepMs = positiveNumber(process.env.RB_SWEEP_MS, 60_000);

const store = dbPath ? await openSqliteStore(dbPath) : new MemoryStore();
const aiEngine = resolveEngine(process.env.AI_ENGINE);
const game = new GameServer({ store, roomTtlMs, aiCompanion: createCompanion(aiEngine) });
// 设了 RB_STATIC_DIR 才同源托管前端产物；不设时行为与原来完全一致
const staticDir = process.env.RB_STATIC_DIR;
const { http } = createHttpServer(game, staticDir ? { staticDir } : {});

const sweepTimer = setInterval(() => {
  const reclaimed = game.sweep();
  if (reclaimed > 0) console.log(`[server] 回收空闲房间 ${reclaimed} 个`);
}, sweepMs);
sweepTimer.unref();

http.listen(port, () => {
  console.log(`[server] 共鸣之桥服务端已启动 http://localhost:${port}`);
  console.log(`[server] WebSocket: ws://localhost:${port}/ws  健康检查: /healthz`);
  console.log(`[server] 存储: ${dbPath ? `SQLite ${dbPath}` : "内存（RB_DB 未设置，事件不落盘）"}`);
  console.log(`[server] 静态托管: ${staticDir ? staticDir : "未启用（RB_STATIC_DIR 未设置，除 /healthz 与 /content 外一律 404）"}`);
  console.log(`[server] 房间空闲 ${Math.round(roomTtlMs / 1000)} 秒后回收，每 ${Math.round(sweepMs / 1000)} 秒扫描一次`);
  console.log(
    `[server] 陪练引擎: ${aiEngine}${aiEngine === "rule" ? "（本地规则，零费用）" : "（适配层未接入，AI 房间会被拒）"}`,
  );
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    clearInterval(sweepTimer);
    http.close();
    game.close();
    process.exit(0);
  });
}
