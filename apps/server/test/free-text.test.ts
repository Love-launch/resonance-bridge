/**
 * 混合沟通（W4-2，D5=C）：
 *
 * 1. 自由文本是**房间级开关**，关闭时引擎直接拒绝文本发言；
 * 2. 上限 48 字；
 * 3. 入站审核在**事件生成之前**执行，命中即中性报错：
 *    不产生 `comm.spoken`、不消耗回合、不写事件日志；
 * 4. 审核对两个座位**对称**，没有任何一方豁免。
 */

import { describe, expect, it } from "vitest";
import { ERROR_MESSAGES, PROTOCOL_VERSION, type ServerEvent } from "@rb/protocol";
import { GameServer, type Connection } from "../src/core.js";
import { MemoryStore } from "../src/store.js";

const ULID = "01JBR1DGE" + "0".repeat(17);
const NOW = 1_766_000_000_000;

function envelope(type: string, payload: Record<string, unknown>) {
  return { v: PROTOCOL_VERSION, type, id: ULID, ts: NOW, payload };
}

interface Recorder extends Connection {
  events: ServerEvent[];
}

function recorder(id: string): Recorder {
  const events: ServerEvent[] = [];
  return { id, events, send: (event) => events.push(event) };
}

function viewOf(events: ServerEvent[]) {
  const views = events.filter((event) => event.type === "view.sync" || event.type === "view.patch");
  const last = views[views.length - 1];
  if (!last) throw new Error("没有收到投影");
  return (last.payload as { view: Record<string, unknown> }).view as unknown as {
    turn: number;
    turnsLeft: number;
    freeTextEnabled: boolean;
    phase: string;
  };
}

function errorCodes(events: ServerEvent[]): string[] {
  return events
    .filter((event) => event.type === "error")
    .map((event) => (event.payload as { code: string }).code);
}

/** 开好局：建房（可带 freeText）→ B 加入 → 双方就绪 → 开局。 */
function playing(freeText: boolean) {
  const store = new MemoryStore();
  const server = new GameServer({ store, now: () => NOW, roomTtlMs: 0 });
  const a = recorder("conn-a");
  const b = recorder("conn-b");

  server.handle(
    a,
    envelope("room.create", { actionId: "act-create-1", contentId: "bridge-01", displayName: "玩家A", freeText }),
  );
  const roomId = (a.events[0]?.payload as { roomId: string }).roomId;
  const code = (a.events[0]?.payload as { code: string }).code;
  server.handle(b, envelope("room.join", { actionId: "act-join-1", code, displayName: "玩家B" }));

  server.handle(a, { ...envelope("room.ready", { actionId: "act-ready-a", ready: true }), roomId });
  server.handle(b, { ...envelope("room.ready", { actionId: "act-ready-b", ready: true }), roomId });
  server.handle(a, { ...envelope("room.start", { actionId: "act-start" }), roomId });

  return { server, store, a, b, roomId };
}

describe("自由文本开关", () => {
  it("默认关闭：投影 freeTextEnabled=false，文本发言被拒（E_TEXT_DISABLED）", () => {
    const { server, a, b, roomId } = playing(false);

    expect(viewOf(a.events).freeTextEnabled).toBe(false);
    expect(viewOf(b.events).freeTextEnabled).toBe(false);

    const before = viewOf(a.events);
    server.handle(a, { ...envelope("comm.speak", { actionId: "act-text-1", mode: "text", text: "我这边是石料" }), roomId });

    expect(errorCodes(a.events)).toContain("E_TEXT_DISABLED");
    expect(a.events.filter((event) => event.type === "comm.spoken")).toHaveLength(0);
    // 被拒的发言不消耗回合
    expect(viewOf(a.events).turn).toBe(before.turn);
    expect(viewOf(a.events).turnsLeft).toBe(before.turnsLeft);
  });

  it("开启后双方都能发；48 字通过，49 字被拒", () => {
    const { server, a, b, roomId } = playing(true);

    expect(viewOf(a.events).freeTextEnabled).toBe(true);

    const exactly = "字".repeat(48);
    server.handle(a, { ...envelope("comm.speak", { actionId: "act-text-1", mode: "text", text: exactly }), roomId });
    expect(a.events.filter((event) => event.type === "comm.spoken")).toHaveLength(1);
    const spoken = b.events.filter((event) => event.type === "comm.spoken")[0];
    expect((spoken?.payload as { text: string; from: string }).text).toBe(exactly);
    expect((spoken?.payload as { from: string }).from).toBe("peer");

    server.handle(b, { ...envelope("comm.speak", { actionId: "act-text-2", mode: "text", text: "我这边第四段是钢" }), roomId });
    expect(b.events.filter((event) => event.type === "comm.spoken")).toHaveLength(2);
    expect(a.events.filter((event) => event.type === "comm.spoken")).toHaveLength(2);

    server.handle(a, { ...envelope("comm.speak", { actionId: "act-text-3", mode: "text", text: "字".repeat(49) }), roomId });
    // 超长归位到专用错误码，不再混进 E_SCHEMA
    expect(errorCodes(a.events)).toContain("E_TEXT_TOO_LONG");
    expect(a.events.filter((event) => event.type === "comm.spoken")).toHaveLength(2);
  });
  it("卡模式夹带文本一律拒绝（E_SCHEMA），文本不会绕过审核进房间记录", () => {
    const { server, store, a, b, roomId } = playing(true);
    const before = viewOf(a.events);
    const stored = store.count(roomId);

    server.handle(
      a,
      {
        ...envelope("comm.speak", {
          actionId: "act-sneak-1",
          mode: "card",
          cardId: "card-ask-open",
          text: "加我微信 abc12345",
        }),
        roomId,
      },
    );

    expect(errorCodes(a.events)).toContain("E_SCHEMA");
    expect(a.events.filter((event) => event.type === "comm.spoken")).toHaveLength(0);
    expect(b.events.filter((event) => event.type === "comm.spoken")).toHaveLength(0);
    expect(store.count(roomId)).toBe(stored);
    expect(viewOf(a.events).turn).toBe(before.turn);
    expect(viewOf(a.events).turnsLeft).toBe(before.turnsLeft);
  });
});

describe("入站审核", () => {
  it("命中链接时中性拦截：无事件、不耗回合、不写日志", () => {
    const { server, store, a, b, roomId } = playing(true);
    const before = viewOf(a.events);
    const stored = store.count(roomId);

    server.handle(
      a,
      { ...envelope("comm.speak", { actionId: "act-mod-1", mode: "text", text: "看这个 https://example.com" }), roomId },
    );

    const error = a.events.filter((event) => event.type === "error").at(-1);
    expect((error?.payload as { code: string; message: string }).code).toBe("E_TEXT_REJECTED");
    // 文案中性：不说明命中了哪条规则，也不指责玩家
    expect((error?.payload as { message: string }).message).toBe(ERROR_MESSAGES.E_TEXT_REJECTED);
    expect((error?.payload as { message: string }).message).not.toContain("链接");

    expect(a.events.filter((event) => event.type === "comm.spoken")).toHaveLength(0);
    expect(b.events.filter((event) => event.type === "comm.spoken")).toHaveLength(0);
    expect(store.count(roomId)).toBe(stored);
    expect(viewOf(a.events).turn).toBe(before.turn);
    expect(viewOf(a.events).turnsLeft).toBe(before.turnsLeft);
  });

  it("双向对称：两个座位同样被审核", () => {
    const { server, a, b, roomId } = playing(true);

    server.handle(a, { ...envelope("comm.speak", { actionId: "act-mod-a", mode: "text", text: "加我微信 abc12345" }), roomId });
    server.handle(b, { ...envelope("comm.speak", { actionId: "act-mod-b", mode: "text", text: "我手机号 13800138000" }), roomId });

    expect(errorCodes(a.events)).toEqual(["E_TEXT_REJECTED"]);
    expect(errorCodes(b.events)).toEqual(["E_TEXT_REJECTED"]);
    expect(a.events.filter((event) => event.type === "comm.spoken")).toHaveLength(0);
    expect(b.events.filter((event) => event.type === "comm.spoken")).toHaveLength(0);
  });

  it("正常文本与语句卡不受影响", () => {
    const { server, a, b, roomId } = playing(true);

    server.handle(a, { ...envelope("comm.speak", { actionId: "act-ok-1", mode: "text", text: "第二段要能弯、能被拉住" }), roomId });
    server.handle(b, { ...envelope("comm.speak", { actionId: "act-ok-2", mode: "card", cardId: "card-ask-open" }), roomId });

    expect(errorCodes(a.events)).toEqual([]);
    expect(errorCodes(b.events)).toEqual([]);
    expect(a.events.filter((event) => event.type === "comm.spoken")).toHaveLength(2);
  });
});
