/**
 * 传输层加固：单帧体积上限。
 *
 * 用真实 HTTP + WebSocket 端口（0 = 随机端口）跑，验证的是线上路径而不是函数；
 * 超过上限时客户端应收到 `E_TOO_LARGE`，随后以 1009 关闭。
 */

import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { MAX_MESSAGE_BYTES, type ServerEvent } from "@rb/protocol";
import { WebSocket } from "ws";
import { GameServer } from "../src/core.js";
import { createHttpServer } from "../src/http.js";

const open: Array<() => void> = [];

afterEach(() => {
  while (open.length > 0) open.pop()?.();
});

async function startServer(): Promise<{ url: string; stop: () => void }> {
  const game = new GameServer();
  const { http } = createHttpServer(game);
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const { port } = http.address() as AddressInfo;
  const stop = () => {
    game.close();
    http.close();
  };
  open.push(stop);
  return { url: `ws://127.0.0.1:${port}/ws`, stop };
}

describe("消息体积上限", () => {
  it("超长帧返回 E_TOO_LARGE 并以 1009 关闭连接", async () => {
    const { url } = await startServer();
    const socket = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", reject);
    });

    const messages: ServerEvent[] = [];
    socket.on("message", (data) => messages.push(JSON.parse(data.toString()) as ServerEvent));
    const closed = new Promise<number>((resolve) => socket.once("close", (code) => resolve(code)));

    socket.send(
      JSON.stringify({
        v: "0.1",
        type: "comm.speak",
        id: "01JBR1DGE" + "0".repeat(17),
        ts: 1_766_000_000_000,
        payload: { actionId: "act-huge", mode: "text", text: "x".repeat(MAX_MESSAGE_BYTES + 100) },
      }),
    );

    expect(await closed).toBe(1009);
    expect(messages).toHaveLength(1);
    expect((messages[0]?.payload as { code: string }).code).toBe("E_TOO_LARGE");
  });
});

describe("业务异常隔离", () => {
  it("handle 抛错只回 E_INTERNAL，连接与其他消息都不受影响", async () => {
    // 故意让业务层每次抛错：传输层必须兜住，而不是让进程退出
    const broken = {
      handle() {
        throw new Error("boom");
      },
      disconnect() {},
      roomCount: 0,
      listContent: () => [],
    } as unknown as GameServer;

    const { http } = createHttpServer(broken);
    await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
    const { port } = http.address() as AddressInfo;
    open.push(() => http.close());

    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", reject);
    });

    const messages: ServerEvent[] = [];
    socket.on("message", (data) => messages.push(JSON.parse(data.toString()) as ServerEvent));

    const hello = { v: "0.1", id: "01JBR1DGE" + "0".repeat(17), ts: 1_766_000_000_000, payload: {} };
    socket.send(JSON.stringify({ ...hello, type: "room.create" }));
    await new Promise((resolve) => setTimeout(resolve, 150));
    socket.send(JSON.stringify({ ...hello, type: "room.join" }));
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(messages).toHaveLength(2);
    for (const message of messages) {
      expect(message.type).toBe("error");
      expect((message.payload as { code: string }).code).toBe("E_INTERNAL");
    }
    // 连接仍然可用：异常只影响这一条消息
    expect(socket.readyState).toBe(WebSocket.OPEN);
    socket.close();
  });
});
