/**
 * 服务端入口。
 *
 * 环境变量：
 * - `PORT`   监听端口，默认 8787
 * - `RB_DB`  SQLite 文件路径；不设置则用内存存储（事件不落盘）
 *
 * 不读取任何模型/云服务密钥：AI 陪练默认走规则引擎（见 services/ai）。
 */

import { GameServer } from "./core.js";
import { createHttpServer } from "./http.js";
import { MemoryStore, openSqliteStore } from "./store.js";

const port = Number(process.env.PORT ?? 8787);
const dbPath = process.env.RB_DB;

const store = dbPath ? await openSqliteStore(dbPath) : new MemoryStore();
const game = new GameServer({ store });
const { http } = createHttpServer(game);

http.listen(port, () => {
  console.log(`[server] 共鸣之桥服务端已启动 http://localhost:${port}`);
  console.log(`[server] WebSocket: ws://localhost:${port}/ws  健康检查: /healthz`);
  console.log(`[server] 存储: ${dbPath ? `SQLite ${dbPath}` : "内存（RB_DB 未设置，事件不落盘）"}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    http.close();
    game.close();
    process.exit(0);
  });
}
