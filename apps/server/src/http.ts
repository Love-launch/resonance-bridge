/** HTTP + WebSocket 传输层：只做接线，不含业务判断。 */

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";
import { MAX_MESSAGE_BYTES, PROTOCOL_VERSION, type ServerEvent } from "@rb/protocol";
import type { Connection, GameServer } from "./core.js";
import { ulid } from "./ids.js";

function frameBytes(data: unknown): number {
  if (typeof data === "string") return Buffer.byteLength(data, "utf8");
  if (Array.isArray(data)) return data.reduce<number>((sum, part) => sum + frameBytes(part), 0);
  if (data instanceof ArrayBuffer) return data.byteLength;
  if (ArrayBuffer.isView(data)) return data.byteLength;
  return 0;
}

function tooLarge(): ServerEvent {
  return {
    v: PROTOCOL_VERSION,
    id: ulid(),
    ts: Date.now(),
    type: "error",
    payload: { code: "E_TOO_LARGE", message: `单帧消息不得超过 ${MAX_MESSAGE_BYTES} 字节` },
  } as ServerEvent;
}

export function createHttpServer(server: GameServer) {
  const http = createServer((request, response) => {
    if (request.url === "/healthz") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: true, rooms: server.roomCount }));
      return;
    }

    // 场景目录：公开元数据，允许跨源读取（静态托管的前端要能直接拉）。
    // 线索与房间状态都不在这里，跨源读到的最多是「有哪些场景」。
    if (request.url === "/content" && (request.method === "GET" || request.method === "HEAD")) {
      let body: string;
      try {
        body = JSON.stringify({ items: server.listContent() });
      } catch {
        response.writeHead(500, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "content_unavailable" }));
        return;
      }
      response.writeHead(200, {
        "content-type": "application/json; charset=utf-8",
        "access-control-allow-origin": "*",
        "cache-control": "public, max-age=60",
      });
      response.end(request.method === "HEAD" ? undefined : body);
      return;
    }

    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "not_found" }));
  });

  // 帧层的硬上限放宽到 2 倍：先让业务层回一个稳定的 `E_TOO_LARGE` 再关闭；
  // 超过 2 倍的帧由 ws 直接断开（无协议事件），这是最后一道兜底。
  const wss = new WebSocketServer({ server: http, path: "/ws", maxPayload: MAX_MESSAGE_BYTES * 2 });

  wss.on("connection", (socket) => {
    const connection: Connection = {
      id: ulid(),
      send(event: ServerEvent) {
        socket.send(JSON.stringify(event));
      },
    };

    socket.on("message", (data) => {
      if (frameBytes(data) > MAX_MESSAGE_BYTES) {
        connection.send(tooLarge());
        socket.close(1009, "message too large");
        return;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(Buffer.isBuffer(data) ? data.toString("utf8") : String(data));
      } catch {
        server.handle(connection, { type: "__invalid_json__" });
        return;
      }
      server.handle(connection, parsed);
    });

    socket.on("close", () => server.disconnect(connection));
  });

  return { http, wss, address: () => http.address() as AddressInfo | null };
}
