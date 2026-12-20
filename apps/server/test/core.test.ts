import { describe, expect, it } from "vitest";
import { PROTOCOL_VERSION, type ServerEvent } from "@rb/protocol";
import { loadContent } from "@rb/content";
import { solutionOf } from "@rb/engine";
import { findLeaks } from "@rb/testkit";
import { GameServer, type Connection } from "../src/core.js";
import { MemoryStore } from "../src/store.js";

const ULID = "01JBR1DGE" + "0".repeat(17);

function envelope(type: string, payload: Record<string, unknown>) {
  return { v: PROTOCOL_VERSION, type, id: ULID, ts: 1_766_000_000_000, payload };
}

interface Recorder extends Connection {
  events: ServerEvent[];
}

function recorder(id: string): Recorder {
  const events: ServerEvent[] = [];
  return {
    id,
    events,
    send(event: ServerEvent) {
      events.push(event);
    },
  };
}

function types(events: ServerEvent[]): string[] {
  return events.map((event) => event.type);
}

function lastView(events: ServerEvent[]) {
  const views = events.filter((event) => event.type === "view.sync" || event.type === "view.patch");
  const last = views[views.length - 1];
  if (!last) throw new Error("没有收到投影");
  return (last.payload as { view: Record<string, unknown> }).view as never as {
    myClues: Array<{ text: string }>;
    phase: string;
    seq: number;
    viewHash: string;
    labels: { aiSimulated: string };
  };
}

function content() {
  const loaded = loadContent("bridge-01");
  if (!loaded.ok) throw new Error(loaded.errors.join("; "));
  return loaded.value.content;
}

function serverWithStore(): { server: GameServer; store: MemoryStore } {
  const store = new MemoryStore();
  return { server: new GameServer({ store, now: () => 1_766_000_000_000 }), store };
}

describe("房间与入座", () => {
  it("创建房间返回 6 位房间码与凭证，并下发首份投影", () => {
    const { server } = serverWithStore();
    const a = recorder("conn-a");
    server.handle(a, envelope("room.create", { actionId: "act-create-1", contentId: "bridge-01", displayName: "玩家A" }));

    expect(types(a.events)).toEqual(["room.created", "view.sync"]);
    const created = a.events[0]?.payload as { code: string; roomId: string; credential: string };
    expect(created.code).toMatch(/^[A-Z0-9]{6}$/);
    expect(created.roomId).toMatch(/^rb_room_[a-z0-9]{6,32}$/);
    expect(created.credential).toMatch(/^rb_sess_[A-Za-z0-9_-]{20,}$/);

    const view = lastView(a.events);
    expect(view.myClues).toHaveLength(3);
    expect(view.labels.aiSimulated).toBe("AI 模拟，非真人");
  });

  it("第二位玩家加入后，双方的投影都标记对方在线", () => {
    const { server } = serverWithStore();
    const a = recorder("conn-a");
    const b = recorder("conn-b");
    server.handle(a, envelope("room.create", { actionId: "act-create-1", contentId: "bridge-01", displayName: "玩家A" }));
    const code = (a.events[0]?.payload as { code: string }).code;

    server.handle(b, envelope("room.join", { actionId: "act-join-1", code, displayName: "玩家B" }));
    expect(types(b.events).slice(0, 2)).toEqual(["room.joined", "room.seatChanged"]);

    const viewB = lastView(b.events);
    expect(viewB.myClues).toHaveLength(3);
    const viewA = lastView(a.events);
    expect(JSON.stringify(viewA).includes('"online":true')).toBe(true);
  });

  it("房间码错误或房间已满时返回稳定错误码", () => {
    const { server } = serverWithStore();
    const a = recorder("conn-a");
    server.handle(a, envelope("room.create", { actionId: "act-create-1", contentId: "bridge-01", displayName: "玩家A" }));
    const code = (a.events[0]?.payload as { code: string }).code;

    const stranger = recorder("conn-x");
    server.handle(stranger, envelope("room.join", { actionId: "act-join-x", code: "ZZZZZZ", displayName: "玩家X" }));
    expect((stranger.events[0]?.payload as { code: string }).code).toBe("E_NOT_FOUND");

    const b = recorder("conn-b");
    const c = recorder("conn-c");
    server.handle(b, envelope("room.join", { actionId: "act-join-1", code, displayName: "玩家B" }));
    server.handle(c, envelope("room.join", { actionId: "act-join-2", code, displayName: "玩家C" }));
    expect((c.events[0]?.payload as { code: string }).code).toBe("E_ROOM_FULL");
  });
});

describe("一整局", () => {
  function twoPlayers() {
    const { server, store } = serverWithStore();
    const a = recorder("conn-a");
    const b = recorder("conn-b");
    server.handle(a, envelope("room.create", { actionId: "act-create-1", contentId: "bridge-01", displayName: "玩家A", freeText: true }));
    const roomId = (a.events[0]?.payload as { roomId: string }).roomId;
    const code = (a.events[0]?.payload as { code: string }).code;
    server.handle(b, envelope("room.join", { actionId: "act-join-1", code, displayName: "玩家B" }));
    return { server, store, a, b, roomId };
  }

  it("就绪 → 开局 → 发言 → 提交正确答案，双方都收到结算与复盘", () => {
    const { server, a, b, roomId } = twoPlayers();

    for (const [conn, act] of [
      [a, "act-ready-a"],
      [b, "act-ready-b"],
    ] as const) {
      server.handle(conn, { ...envelope("room.ready", { actionId: act, ready: true }), roomId });
    }
    server.handle(a, { ...envelope("room.start", { actionId: "act-start" }), roomId });
    server.handle(a, { ...envelope("comm.speak", { actionId: "act-speak-1", mode: "text", text: "我这边第一段是石料" }), roomId });

    const solution = solutionOf(content());
    if (!solution.ok) throw new Error(solution.message);
    const segments = [...solution.bySegment.entries()].map(([index, choice]) => ({ index, choice }));
    server.handle(a, { ...envelope("bridge.submit", { actionId: "act-submit", segments }), roomId });

    expect(types(a.events)).toContain("bridge.settled");
    expect(types(a.events)).toContain("debrief.ready");
    expect(types(b.events)).toContain("bridge.settled");
    expect(lastView(a.events).phase).toBe("settled");
    expect(lastView(b.events).phase).toBe("settled");
  });

  it("同一 actionId 重复提交只生效一次", () => {
    const { server, a, b, roomId } = twoPlayers();
    for (const [conn, act] of [
      [a, "act-ready-a"],
      [b, "act-ready-b"],
    ] as const) {
      server.handle(conn, { ...envelope("room.ready", { actionId: act, ready: true }), roomId });
    }
    server.handle(a, { ...envelope("room.start", { actionId: "act-start" }), roomId });

    const speak = { ...envelope("comm.speak", { actionId: "act-same", mode: "text", text: "同一句话" }), roomId };
    server.handle(a, speak);
    server.handle(a, speak);
    server.handle(a, speak);

    const spoken = b.events.filter((event) => event.type === "comm.spoken");
    expect(spoken).toHaveLength(1);
    expect((spoken[0]?.payload as { from: string }).from).toBe("peer");
  });

  it("同一 actionId 换载荷时回 E_CONFLICT，不吐旧结果", () => {
    const { server, a, b, roomId } = twoPlayers();
    for (const [conn, act] of [
      [a, "act-ready-a"],
      [b, "act-ready-b"],
    ] as const) {
      server.handle(conn, { ...envelope("room.ready", { actionId: act, ready: true }), roomId });
    }
    server.handle(a, { ...envelope("room.start", { actionId: "act-start" }), roomId });

    server.handle(a, { ...envelope("comm.speak", { actionId: "act-dup-01", mode: "text", text: "第一句" }), roomId });
    server.handle(a, { ...envelope("comm.speak", { actionId: "act-dup-01", mode: "text", text: "换了内容" }), roomId });

    const error = a.events.filter((event) => event.type === "error").at(-1);
    expect((error?.payload as { code: string }).code).toBe("E_CONFLICT");
    // 冲突不产生第二条发言：旧结果没有被静默重放，新内容也没有落地
    expect(b.events.filter((event) => event.type === "comm.spoken")).toHaveLength(1);
  });

  it("对方的线索文本从不出现在任一角色的下行消息里", () => {
    const { server, a, b, roomId } = twoPlayers();
    const loaded = content();
    const aTexts = loaded.roles.a.clues.map((clue) => clue.text);
    const bTexts = loaded.roles.b.clues.map((clue) => clue.text);

    for (const [conn, act] of [
      [a, "act-ready-a"],
      [b, "act-ready-b"],
    ] as const) {
      server.handle(conn, { ...envelope("room.ready", { actionId: act, ready: true }), roomId });
    }
    server.handle(a, { ...envelope("room.start", { actionId: "act-start" }), roomId });

    expect(findLeaks(JSON.stringify(a.events), bTexts)).toEqual([]);
    expect(findLeaks(JSON.stringify(b.events), aTexts)).toEqual([]);
  });

  it("事件日志按 seq 追加且可回放（行数与 seq 一致）", () => {
    const { server, store, a, b, roomId } = twoPlayers();
    for (const [conn, act] of [
      [a, "act-ready-a"],
      [b, "act-ready-b"],
    ] as const) {
      server.handle(conn, { ...envelope("room.ready", { actionId: act, ready: true }), roomId });
    }
    server.handle(a, { ...envelope("room.start", { actionId: "act-start" }), roomId });

    expect(store.count(roomId)).toBeGreaterThan(0);
    const lastSeq = lastView(a.events).seq;
    expect(lastSeq).toBe(store.count(roomId));
  });
});

describe("会话", () => {
  it("凭凭证可以重连并拿到全量投影", () => {
    const { server } = serverWithStore();
    const a = recorder("conn-a");
    server.handle(a, envelope("room.create", { actionId: "act-create-1", contentId: "bridge-01", displayName: "玩家A" }));
    const credential = (a.events[0]?.payload as { credential: string }).credential;

    const again = recorder("conn-a2");
    server.handle(again, envelope("session.resume", { credential, lastSeq: 0 }));
    expect(types(again.events)).toContain("view.sync");
    expect(lastView(again.events).myClues).toHaveLength(3);
  });

  it("无效凭证返回 E_UNAUTHENTICATED", () => {
    const { server } = serverWithStore();
    const stranger = recorder("conn-x");
    server.handle(
      stranger,
      envelope("session.resume", { credential: `rb_sess_${"y".repeat(32)}`, lastSeq: 0 }),
    );
    expect((stranger.events[0]?.payload as { code: string }).code).toBe("E_UNAUTHENTICATED");
  });

  it("未加入房间就发动作返回 E_UNAUTHENTICATED", () => {
    const { server } = serverWithStore();
    const stranger = recorder("conn-x");
    server.handle(stranger, envelope("room.ready", { actionId: "act-ready", ready: true }));
    expect((stranger.events[0]?.payload as { code: string }).code).toBe("E_UNAUTHENTICATED");
  });

  it("未知消息类型返回 E_UNSUPPORTED_TYPE", () => {
    const { server } = serverWithStore();
    const a = recorder("conn-a");
    server.handle(a, envelope("room.hack", {}));
    expect((a.events[0]?.payload as { code: string }).code).toBe("E_UNSUPPORTED_TYPE");
  });
});
