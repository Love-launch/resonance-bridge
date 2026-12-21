/** HTTP + WebSocket 传输层：只做接线，不含业务判断。 */

import { createReadStream } from "node:fs";
import { statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, resolve, sep } from "node:path";
import { WebSocketServer } from "ws";
import { ERROR_MESSAGES, MAX_MESSAGE_BYTES, PROTOCOL_VERSION, type ServerEvent } from "@rb/protocol";
import type { Connection, GameServer } from "./core.js";
import { ulid } from "./ids.js";

/** 静态托管用到的类型表：只覆盖前端构建产物里会出现的扩展名。 */
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

/**
 * 静态托管（`RB_STATIC_DIR`）。返回 `true` 表示这个请求已经处理完。
 *
 * 规则：
 * - 只接管 GET / HEAD；`/ws`、`/healthz`、`/content` 永远不归它管；
 * - 路径越界（`..`、绝对路径逃逸）一律不接管，交给外层回 404；
 * - 找不到文件且路径没有扩展名时回落到 `index.html`（前端路由），
 *   有扩展名则当资源缺失处理，不拿 HTML 冒充 JS；
 * - 带 hash 的 `/assets/*` 长缓存，其余（含 index.html）用 `no-cache`。
 */
function serveStatic(request: IncomingMessage, response: ServerResponse, root: string): boolean {
  if (request.method !== "GET" && request.method !== "HEAD") return false;

  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(request.url ?? "/", "http://placeholder").pathname);
  } catch {
    return false;
  }
  if (pathname === "/ws" || pathname === "/healthz" || pathname === "/content") return false;

  // 解析后必须仍在静态目录内：`..`、`%2e%2e` 之类的越界请求不接管
  const target = resolve(root, `.${pathname}`);
  if (target !== root && !target.startsWith(root + sep)) return false;

  let file = target;
  let size: number;
  try {
    const info = statSync(file);
    if (info.isDirectory()) {
      file = join(file, "index.html");
      size = statSync(file).size;
    } else {
      size = info.size;
    }
  } catch {
    // 没有扩展名的路径是前端路由，回落到 index.html；有扩展名就是真的缺资源
    if (extname(pathname) !== "") return false;
    file = join(root, "index.html");
    try {
      size = statSync(file).size;
    } catch {
      return false;
    }
  }

  const headers: Record<string, string> = {
    "content-type": MIME[extname(file).toLowerCase()] ?? "application/octet-stream",
    "content-length": String(size),
    "cache-control": pathname.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
  };

  // HEAD 只回头，不读文件
  if (request.method === "HEAD") {
    response.writeHead(200, headers);
    response.end();
    return true;
  }

  response.writeHead(200, headers);
  const stream = createReadStream(file);
  stream.on("error", () => response.destroy());
  stream.pipe(response);
  return true;
}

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

/** 单次消息处理异常的兜底：只回这一条错误，连接与其他房间都不受影响。 */
function internalError(): ServerEvent {
  return {
    v: PROTOCOL_VERSION,
    id: ulid(),
    ts: Date.now(),
    type: "error",
    payload: { code: "E_INTERNAL", message: ERROR_MESSAGES.E_INTERNAL },
  } as ServerEvent;
}

/** 业务层抛错不能带走进程：记日志，给当前连接回稳定错误码。 */
function guard(connection: Connection, action: () => void): void {
  try {
    action();
  } catch (error) {
    console.error("[server] 处理消息时异常", error);
    try {
      connection.send(internalError());
    } catch {
      // 连接已经不可写：异常已被隔离，无需再处理
    }
  }
}

export interface HttpServerOptions {
  /**
   * 前端构建产物目录。**不设置时行为与之前完全一致**（除 `/healthz`、`/content` 外一律 404 JSON）；
   * 设置后（`RB_STATIC_DIR`）由服务端同源托管页面，`/ws` 与 REST 路径优先级不变。
   */
  staticDir?: string;
}

export function createHttpServer(server: GameServer, options: HttpServerOptions = {}) {
  const staticRoot = options.staticDir ? resolve(options.staticDir) : null;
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

    if (staticRoot && serveStatic(request, response, staticRoot)) return;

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
      close() {
        // 席位被同角色的新连接接管：发完 E_CONFLICT 再关，客户端能区分「被顶号」和「网络断」
        socket.close(4001, "session resumed elsewhere");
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
        guard(connection, () => server.handle(connection, { type: "__invalid_json__" }));
        return;
      }
      guard(connection, () => server.handle(connection, parsed));
    });

    socket.on("close", () => guard(connection, () => server.disconnect(connection)));
  });

  return { http, wss, address: () => http.address() as AddressInfo | null };
}
