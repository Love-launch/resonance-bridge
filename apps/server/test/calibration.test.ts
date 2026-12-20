import { describe, expect, it } from "vitest";
import { PROTOCOL_VERSION, type ServerEvent } from "@rb/protocol";
import { GameServer, type Connection } from "../src/core.js";
import { DEFAULT_ACTION_RULE, DEFAULT_SPEAK_RULE } from "../src/rate.js";

/**
 * 限流阈值校准的可执行依据（ADR 0004）。
 *
 * 这里用**默认规则**（不注入自定义窗口）跑一遍整局动作序列，
 * 时钟固定在同一时刻，等于把所有动作压进同一个窗口——比真实对局更严苛。
 */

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

function errorCodes(events: ServerEvent[]): string[] {
  return events
    .filter((event) => event.type === "error")
    .map((event) => (event.payload as { code?: string }).code ?? "");
}

/** 失败时能直接看出是哪条动作被拒。 */
function errorDetails(events: ServerEvent[]): string[] {
  return events
    .filter((event) => event.type === "error")
    .map((event) => {
      const payload = event.payload as { code?: string; message?: string };
      return `${payload.code ?? "?"}: ${payload.message ?? ""}`;
    });
}

/** 一局已经开打的房间。 */
function playingRoom(server: GameServer) {
  const a = recorder("conn-a");
  const b = recorder("conn-b");
  server.handle(a, envelope("room.create", { actionId: "act-create", contentId: "bridge-01", displayName: "玩家A", freeText: true }));
  const created = a.events[0]?.payload as { code: string; roomId: string };
  server.handle(b, envelope("room.join", { actionId: "act-join", code: created.code, displayName: "玩家B" }));
  server.handle(a, { ...envelope("room.ready", { actionId: "act-ready-a", ready: true }), roomId: created.roomId });
  server.handle(b, { ...envelope("room.ready", { actionId: "act-ready-b", ready: true }), roomId: created.roomId });
  server.handle(a, { ...envelope("room.start", { actionId: "act-start" }), roomId: created.roomId });
  return { a, b, roomId: created.roomId };
}

describe("默认限流阈值与整局节奏", () => {
  it("阈值就是 ADR 0004 定案的值", () => {
    expect(DEFAULT_SPEAK_RULE).toEqual({ limit: 6, windowMs: 10_000 });
    expect(DEFAULT_ACTION_RULE).toEqual({ limit: 30, windowMs: 10_000 });
  });

  it("整局动作（6+2 次发言、6 次指定、提交、复盘已读）不触发限流", () => {
    // 时钟不前进：所有动作都落在同一个 10 秒窗口里，是极端情况
    const server = new GameServer({ now: () => T0 });
    const { a, b, roomId } = playingRoom(server);

    // A 连发 6 张卡：三条线索 + 三次追问/复述
    for (let i = 1; i <= 6; i += 1) {
      server.handle(a, { ...envelope("comm.speak", { actionId: `act-a-speak-${i}`, mode: "text", text: `A 第 ${i} 句` }), roomId });
    }
    // B 回应两次
    for (let i = 1; i <= 2; i += 1) {
      server.handle(b, { ...envelope("comm.speak", { actionId: `act-b-speak-${i}`, mode: "text", text: `B 第 ${i} 句` }), roomId });
    }
    // 六段各由持有线索的一侧指定（bridge-01 的正确解）
    const solution: Record<number, string> = { 1: "stone", 2: "rope", 3: "plank", 4: "steel", 5: "wood", 6: "brick" };
    for (const [conn, indexes] of [
      [a, [1, 2, 3]],
      [b, [4, 5, 6]],
    ] as const) {
      for (const index of indexes) {
        server.handle(conn, {
          ...envelope("bridge.assign", { actionId: `act-assign-${index}`, segment: index, choice: solution[index] }, roomId),
        });
      }
    }
    server.handle(b, {
      ...envelope(
        "bridge.submit",
        {
          actionId: "act-submit",
          segments: [1, 2, 3, 4, 5, 6].map((index) => ({ index, choice: solution[index] })),
        },
        roomId,
      ),
    });
    server.handle(b, { ...envelope("debrief.ack", { actionId: "act-debrief-ack" }), roomId });

    expect(errorDetails(a.events)).toEqual([]);
    expect(errorDetails(b.events)).toEqual([]);
    expect(a.events.filter((event) => event.type === "comm.spoken")).toHaveLength(8);
    expect(b.events.filter((event) => event.type === "bridge.settled").length).toBeGreaterThan(0);
  });

  it("第 7 次发言在窗口内被拒，窗口过后恢复", () => {
    let clock = T0;
    const server = new GameServer({ now: () => clock });
    const { a, roomId } = playingRoom(server);

    for (let i = 1; i <= DEFAULT_SPEAK_RULE.limit; i += 1) {
      server.handle(a, { ...envelope("comm.speak", { actionId: `act-speak-${i}`, mode: "text", text: `第 ${i} 句` }), roomId });
    }
    expect(errorCodes(a.events)).toEqual([]);

    server.handle(a, { ...envelope("comm.speak", { actionId: "act-speak-over", mode: "text", text: "超限" }), roomId });
    expect(errorCodes(a.events)).toEqual(["E_RATE_LIMITED"]);

    clock = T0 + DEFAULT_SPEAK_RULE.windowMs + 1;
    server.handle(a, { ...envelope("comm.speak", { actionId: "act-speak-after", mode: "text", text: "窗口之后" }), roomId });
    expect(errorCodes(a.events)).toEqual(["E_RATE_LIMITED"]);
    expect(a.events.filter((event) => event.type === "comm.spoken")).toHaveLength(DEFAULT_SPEAK_RULE.limit + 1);
  });
});
