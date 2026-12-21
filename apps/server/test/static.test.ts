/**
 * 静态托管开关（`RB_STATIC_DIR`）：
 *
 * - **不设置**时行为必须与之前完全一致：除 `/healthz`、`/content` 外一律 404 JSON；
 * - **设置**时同源托管前端产物，并把无扩展名路径回落到 `index.html`（前端路由），
 *   但缺资源的请求（带扩展名）仍然是 404，不能拿 HTML 冒充 JS。
 */

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { GameServer } from "../src/core.js";
import { createHttpServer, type HttpServerOptions } from "../src/http.js";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

/** 造一个最小的前端构建产物目录。 */
function makeStaticDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "rb-static-"));
  mkdirSync(join(dir, "assets"), { recursive: true });
  writeFileSync(join(dir, "index.html"), "<!doctype html><title>共鸣之桥</title>");
  writeFileSync(join(dir, "assets", "app-abc123.js"), "console.log('rb');");
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function start(options: HttpServerOptions = {}) {
  const game = new GameServer();
  const { http } = createHttpServer(game, options);
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const { port } = http.address() as AddressInfo;
  const stop = () => {
    game.close();
    http.close();
  };
  cleanups.push(stop);
  return { base: `http://127.0.0.1:${port}`, port, stop };
}

/** 用底层 http 请求发原始路径：`fetch` 与 `URL` 会把 `..` 规范化掉，测不到越界。 */
function rawGet(port: number, path: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, path, method: "GET" }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("未设置 RB_STATIC_DIR：行为与之前一致", () => {
  it("根路径仍是 404 JSON，不会被静态层接管", async () => {
    const { base } = await start();
    const response = await fetch(`${base}/`);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });

  it("健康检查与场景目录照旧", async () => {
    const { base } = await start();
    const health = await fetch(`${base}/healthz`);
    expect(health.status).toBe(200);
    expect((await health.json()) as { ok: boolean }).toMatchObject({ ok: true });
    const content = await fetch(`${base}/content`);
    expect(content.status).toBe(200);
  });
});

describe("设置 RB_STATIC_DIR：同源托管前端", () => {
  it("根路径返回 index.html，且不缓存", async () => {
    const dir = makeStaticDir();
    const { base } = await start({ staticDir: dir });
    const response = await fetch(`${base}/`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(response.headers.get("cache-control")).toBe("no-cache");
    expect(await response.text()).toContain("共鸣之桥");
  });

  it("带 hash 的 /assets 资源长缓存，且 content-type 正确", async () => {
    const dir = makeStaticDir();
    const { base } = await start({ staticDir: dir });
    const response = await fetch(`${base}/assets/app-abc123.js`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/javascript");
    expect(response.headers.get("cache-control")).toContain("immutable");
    expect(await response.text()).toBe("console.log('rb');");
  });

  it("无扩展名的前端路由回落到 index.html（SPA fallback）", async () => {
    const dir = makeStaticDir();
    const { base } = await start({ staticDir: dir });
    const response = await fetch(`${base}/room/ABC123`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("共鸣之桥");
  });

  it("带扩展名但文件不存在时仍是 404，不拿 HTML 冒充资源", async () => {
    const dir = makeStaticDir();
    const { base } = await start({ staticDir: dir });
    const response = await fetch(`${base}/assets/missing.js`);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });

  it("HEAD 只回头不返回正文", async () => {
    const dir = makeStaticDir();
    const { base } = await start({ staticDir: dir });
    const response = await fetch(`${base}/`, { method: "HEAD" });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
  });

  it("路径越界（.. 逃出静态目录）不会被接管", async () => {
    const dir = makeStaticDir();
    const { base, port } = await start({ staticDir: dir });
    const escaped = await rawGet(port, "/../package.json");
    expect(escaped.status).toBe(404);
    expect(escaped.body).not.toContain("\"name\"");
    void base;
  });

  it("/healthz 与 /content 的优先级高于静态托管", async () => {
    const dir = makeStaticDir();
    // 即使静态目录里放了同名文件，也不该顶掉健康检查
    writeFileSync(join(dir, "healthz"), "静态文件不该出现");
    const { base } = await start({ staticDir: dir });
    const health = await fetch(`${base}/healthz`);
    expect(health.status).toBe(200);
    expect((await health.json()) as { ok: boolean }).toMatchObject({ ok: true });
    expect(await (await fetch(`${base}/content`)).text()).toContain("items");
  });

  it("静态托管开启后 /ws 仍能正常升级并建房", async () => {
    const dir = makeStaticDir();
    const { port } = await start({ staticDir: dir });
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    cleanups.push(() => socket.close());
    await new Promise<void>((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    });
    // 服务端不会主动打招呼：发一条建房，能收到 room.created 就说明 Upgrade 与业务层都通
    socket.send(
      JSON.stringify({
        v: "0.1",
        type: "room.create",
        id: `01JBR1DGE${"0".repeat(17)}`,
        ts: Date.now(),
        payload: { actionId: "act-static-ws-1", contentId: "bridge-01", displayName: "静态测试", freeText: false, withAi: false },
      }),
    );
    const first = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("没有收到 room.created")), 5000);
      socket.once("message", (data) => {
        clearTimeout(timer);
        resolve(JSON.parse(String(data)) as Record<string, unknown>);
      });
    });
    expect(first.type).toBe("room.created");
  });
});
