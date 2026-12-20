/** HTTP + WebSocket 传输层：只做接线，不含业务判断。 */

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";
import type { ServerEvent } from "@rb/protocol";
import type { Connection, GameServer } from "./core.js";
import { ulid } from "./ids.js";

export function createHttpServer(server: GameServer) {
  const http = createServer((request, response) => {
    if (request.url === "/healthz") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: true, rooms: server.roomCount }));
      return;
    }
    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "not_found" }));
  });

  const wss = new WebSocketServer({ server: http, path: "/ws" });

  wss.on("connection", (socket) => {
    const connection: Connection = {
      id: ulid(),
      send(event: ServerEvent) {
        socket.send(JSON.stringify(event));
      },
    };

    socket.on("message", (data) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(data.toString());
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
