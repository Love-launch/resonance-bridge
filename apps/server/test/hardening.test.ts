import { describe, expect, it } from "vitest";
import { PROTOCOL_VERSION, type ServerEvent } from "@rb/protocol";
import { GameServer, type Connection } from "../src/core.js";

const ULID = "01JBR1DGE" + "0".repeat(17);
const T0 = 1_766_000_000_000;

function envelope(type: string, payload: Record<string, unknown>, roomId?: string) {
  return { v: PROTOCOL_VERSION, type, id: ULID, ts: T0, ...(roomId ? { roomId } : {}), payload };
}

interface Recorder extends Connection {
  events: ServerEvent[];
}

function recorder(id: string): Recorder {
  const events: ServerEvent[] = [];
  return { id, events, send: (event) => events.push(event) };
}

function errorCode(events: ServerEvent[]): string | undefined {
  const last = [...events].reverse().find((event) => event.type === "error");
  return (last?.payload as { code?: string } | undefined)?.code;
}

function errorCount(events: ServerEvent[]): number {
  return events.filter((event) => event.type === "error").length;
}

/** 一个已经开局的两人房间。 */
function playingRoom(server: GameServer) {
  const a = recorder("conn-a");
  const b = recorder("conn-b");
  server.handle(a, envelope("room.create", { actionId: "act-create-1", contentId: "bridge-01", displayName: "玩家A", freeText: true }));
  const created = a.events[0]?.payload as { code: string; roomId: string };
  server.handle(b, envelope("room.join", { actionId: "act-join-1", code: created.code, displayName: "玩家B" }));

  for (const [conn, act] of [
    [a, "act-ready-a"],
    [b, "act-ready-b"],
  ] as const) {
    server.handle(conn, { ...envelope("room.ready", { actionId: act, ready: true }), roomId: created.roomId });
  }
  server.handle(a, { ...envelope("room.start", { actionId: "act-start" }), roomId: created.roomId });
  return { a, b, roomId: created.roomId, code: created.code };
}

describe("空闲房间回收（TTL）", () => {
  it("超过 TTL 后房间被回收，房间码与凭证都不再有效", () => {
    let clock = T0;
    const server = new GameServer({ now: () => clock, roomTtlMs: 1_000 });
    const a = recorder("conn-a");
    server.handle(a, envelope("room.create", { actionId: "act-create-1", contentId: "bridge-01", displayName: "玩家A" }));
    const created = a.events[0]?.payload as { code: string; credential: string };
    expect(server.roomCount).toBe(1);

    clock = T0 + 999;
    expect(server.sweep()).toBe(0);
    expect(server.roomCount).toBe(1);

    clock = T0 + 1_001;
    expect(server.sweep()).toBe(1);
    expect(server.roomCount).toBe(0);
    // 被回收时仍在线的连接会收到明确错误，而不是静默断开
    expect(errorCode(a.events)).toBe("E_TIMEOUT");

    const late = recorder("conn-late");
    server.handle(late, envelope("room.join", { actionId: "act-join-late", code: created.code, displayName: "玩家B" }));
    expect(errorCode(late.events)).toBe("E_NOT_FOUND");

    const resumed = recorder("conn-resume");
    server.handle(resumed, envelope("session.resume", { credential: created.credential, lastSeq: 0 }));
    expect(errorCode(resumed.events)).toBe("E_UNAUTHENTICATED");
  });

  it("有消息往来的房间会被续期，不误杀", () => {
    let clock = T0;
    const server = new GameServer({ now: () => clock, roomTtlMs: 1_000 });
    const { a, roomId } = playingRoom(server);

    clock = T0 + 800;
    server.handle(a, { ...envelope("comm.speak", { actionId: "act-speak-1", mode: "text", text: "还在" }), roomId });
    clock = T0 + 1_500;

    expect(server.sweep()).toBe(0);
    expect(server.roomCount).toBe(1);
  });

  it("roomTtlMs 为 0 表示关闭回收（测试与本地调试用）", () => {
    const server = new GameServer({ now: () => T0 + 10_000_000, roomTtlMs: 0 });
    const a = recorder("conn-a");
    server.handle(a, envelope("room.create", { actionId: "act-create-1", contentId: "bridge-01", displayName: "玩家A" }));
    expect(server.sweep()).toBe(0);
    expect(server.roomCount).toBe(1);
  });
});

describe("限流", () => {
  it("发言超出窗口上限返回 E_RATE_LIMITED，窗口过后恢复", () => {
    let clock = T0;
    const server = new GameServer({
      now: () => clock,
      speakRule: { limit: 2, windowMs: 1_000 },
      actionRule: { limit: 100, windowMs: 1_000 },
    });
    const { a, roomId } = playingRoom(server);

    for (let i = 1; i <= 2; i += 1) {
      server.handle(a, { ...envelope("comm.speak", { actionId: `act-speak-${i}`, mode: "text", text: `第${i}句` }), roomId });
    }
    expect(errorCode(a.events)).toBeUndefined();

    server.handle(a, { ...envelope("comm.speak", { actionId: "act-speak-3", mode: "text", text: "第三句" }), roomId });
    expect(errorCode(a.events)).toBe("E_RATE_LIMITED");

    clock = T0 + 1_100;
    server.handle(a, { ...envelope("comm.speak", { actionId: "act-speak-4", mode: "text", text: "窗口之后" }), roomId });
    expect(a.events.filter((event) => event.type === "comm.spoken")).toHaveLength(3);
  });

  it("动作总体超限也会被拒，但同一 actionId 的重放走缓存不消耗额度", () => {
    const server = new GameServer({
      now: () => T0,
      actionRule: { limit: 2, windowMs: 1_000 },
      speakRule: { limit: 100, windowMs: 1_000 },
    });
    const { a, roomId } = playingRoom(server);

    // A 已经用掉 ready 与 start 两次额度
    server.handle(a, { ...envelope("room.ready", { actionId: "act-ready-again", ready: false }), roomId });
    expect(errorCode(a.events)).toBe("E_RATE_LIMITED");

    const before = errorCount(a.events);
    server.handle(a, { ...envelope("room.start", { actionId: "act-start" }), roomId });
    expect(errorCount(a.events)).toBe(before);
    expect(a.events.filter((event) => event.type === "room.started")).toHaveLength(2);
  });
});
