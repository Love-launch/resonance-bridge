import { describe, expect, it } from "vitest";
import { PROTOCOL_VERSION, type ServerEvent } from "@rb/protocol";
import { GameServer, type Connection } from "../src/core.js";
import { MemoryStore } from "../src/store.js";
import { RateLimiter } from "../src/rate.js";

const ULID = "01JBR1DGE" + "0".repeat(17);
const T0 = 1_766_000_000_000;

function envelope(type: string, payload: Record<string, unknown>, roomId?: string) {
  return { v: PROTOCOL_VERSION, type, id: ULID, ts: T0, ...(roomId ? { roomId } : {}), payload };
}

interface Recorder extends Connection {
  events: ServerEvent[];
  /** 服务端是否主动断开了这条连接（座位被接管时）。 */
  closed: boolean;
}

function recorder(id: string): Recorder {
  const events: ServerEvent[] = [];
  const rec: Recorder = {
    id,
    events,
    closed: false,
    send: (event) => events.push(event),
    close: () => {
      rec.closed = true;
    },
  };
  return rec;
}

function errorCode(events: ServerEvent[]): string | undefined {
  const last = [...events].reverse().find((event) => event.type === "error");
  return (last?.payload as { code?: string } | undefined)?.code;
}

/** 最后一条错误里的 `reason`：`E_CONFLICT` 靠它区分「被顶号」与「需重新加入」。 */
function errorReason(events: ServerEvent[]): string | undefined {
  const last = [...events].reverse().find((event) => event.type === "error");
  return (last?.payload as { reason?: string } | undefined)?.reason;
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

describe("入口限流与内存回收（W5-6）", () => {
  it("同一连接连刷建房会撞 E_RATE_LIMITED，其他连接不受影响，窗口过后恢复", () => {
    let clock = T0;
    const server = new GameServer({ now: () => clock, roomTtlMs: 0, entryRule: { limit: 2, windowMs: 1_000 } });
    const a = recorder("conn-a");
    for (let i = 1; i <= 2; i += 1) {
      server.handle(a, envelope("room.create", { actionId: `act-create-${i}`, contentId: "bridge-01", displayName: "玩家A" }));
    }
    expect(errorCode(a.events)).toBeUndefined();
    expect(server.roomCount).toBe(2);

    server.handle(a, envelope("room.create", { actionId: "act-create-3", contentId: "bridge-01", displayName: "玩家A" }));
    expect(errorCode(a.events)).toBe("E_RATE_LIMITED");
    // 被限流的那次没有建房：房间数不涨
    expect(server.roomCount).toBe(2);

    const b = recorder("conn-b");
    server.handle(b, envelope("room.create", { actionId: "act-create-b1", contentId: "bridge-01", displayName: "玩家B" }));
    expect(errorCode(b.events)).toBeUndefined();

    clock = T0 + 1_100;
    server.handle(a, envelope("room.create", { actionId: "act-create-4", contentId: "bridge-01", displayName: "玩家A" }));
    expect(server.roomCount).toBe(4);
  });

  it("场景目录只读一次，多次请求走缓存", () => {
    let calls = 0;
    const server = new GameServer({
      contentCatalog: () => {
        calls += 1;
        return [];
      },
    });
    server.listContent();
    server.listContent();
    server.listContent();
    expect(calls).toBe(1);
  });

  it("RateLimiter.prune 清掉窗口外的键，不在内存里长期堆积", () => {
    const limiter = new RateLimiter({ limit: 1, windowMs: 1_000 });
    limiter.take("conn-a", T0);
    limiter.take("conn-b", T0);
    expect(limiter.size).toBe(2);
    expect(limiter.prune(T0 + 500)).toBe(0);
    expect(limiter.prune(T0 + 1_001)).toBe(2);
    expect(limiter.size).toBe(0);
  });

  it("幂等回复缓存有条数上限：超出后最早的键被淘汰", () => {
    const server = new GameServer({
      now: () => T0,
      roomTtlMs: 0,
      actionRule: { limit: 100, windowMs: 1_000 },
      speakRule: { limit: 100, windowMs: 1_000 },
      maxRepliesPerRoom: 1,
    });
    const { a, roomId } = playingRoom(server);
    const speak = (n: number) => ({
      ...envelope("comm.speak", { actionId: `act-lru-${n}`, mode: "text", text: `第${n}句` }),
      roomId,
    });

    server.handle(a, speak(1));
    server.handle(a, speak(2));
    // 上限为 1，act-lru-1 已被淘汰：重放它会被当成新动作执行
    server.handle(a, speak(1));
    expect(a.events.filter((event) => event.type === "comm.spoken")).toHaveLength(3);
  });

  it("sweep 会清掉过期回复，之后同一 actionId 重新生效", () => {
    let clock = T0;
    const server = new GameServer({
      now: () => clock,
      roomTtlMs: 0,
      replyTtlMs: 500,
      actionRule: { limit: 100, windowMs: 1_000_000 },
      speakRule: { limit: 100, windowMs: 1_000_000 },
    });
    const { a, roomId } = playingRoom(server);
    const speak = { ...envelope("comm.speak", { actionId: "act-ttl-01", mode: "text", text: "第一句" }), roomId };

    server.handle(a, speak);
    clock = T0 + 600;
    server.sweep();
    server.handle(a, speak);

    expect(a.events.filter((event) => event.type === "comm.spoken")).toHaveLength(2);
  });
});

/** 建一个房间，返回房主连接、凭证与当前 seq。多个用例组共用（W7-3 起提到模块级）。 */
function createdRoom(server: GameServer) {
  const a = recorder("conn-a");
  server.handle(
    a,
    envelope("room.create", { actionId: "act-create-1", contentId: "bridge-01", displayName: "玩家A" }),
  );
  const created = a.events[0]?.payload as { code: string; roomId: string; credential: string };
  const sync = a.events.find((event) => event.type === "view.sync");
  const seq = (sync?.payload as { view: { seq: number } } | undefined)?.view.seq ?? 0;
  return { a, roomId: created.roomId, code: created.code, credential: created.credential, seq };
}

describe("重连（session.resume）", () => {

  it("同角色的旧连接被驱逐：收到 E_CONFLICT、被关闭，座位归新连接", () => {
    const server = new GameServer({});
    const { a, roomId, credential, seq } = createdRoom(server);

    const takeover = recorder("conn-a2");
    server.handle(takeover, envelope("session.resume", { credential, lastSeq: seq }));

    // 旧连接：先收到明确的错误，再被服务端关掉（区别「被顶号」与「网络断」）
    expect(errorCode(a.events)).toBe("E_CONFLICT");
    // 同一错误码下的两种含义靠 reason 区分：这一条是「被顶号」，不是「序号领先」
    expect(errorReason(a.events)).toBe("SESSION_EVICTED");
    expect(a.closed).toBe(true);

    // 旧连接已经没座位了：再发动作按未认证处理，不能和新连接抢同一座位
    server.handle(a, { ...envelope("room.ready", { actionId: "act-stale-ready", ready: true }), roomId });
    expect(errorCode(a.events)).toBe("E_UNAUTHENTICATED");

    // 新连接拿着座位可以正常操作
    server.handle(takeover, { ...envelope("room.ready", { actionId: "act-ready-new", ready: true }), roomId });
    expect(errorCount(takeover.events)).toBe(0);
    expect(takeover.events.some((event) => event.type === "room.seatChanged")).toBe(true);
  });

  it("lastSeq 领先服务端时拒绝恢复（E_CONFLICT），且不绑定座位", () => {
    const server = new GameServer({});
    const { roomId, credential, seq } = createdRoom(server);

    const liar = recorder("conn-liar");
    server.handle(liar, envelope("session.resume", { credential, lastSeq: seq + 5 }));
    expect(errorCode(liar.events)).toBe("E_CONFLICT");
    expect(errorReason(liar.events)).toBe("RESUME_AHEAD");
    expect(liar.events.some((event) => event.type === "view.sync")).toBe(false);

    server.handle(liar, { ...envelope("room.ready", { actionId: "act-liar-ready", ready: true }), roomId });
    expect(errorCode(liar.events)).toBe("E_UNAUTHENTICATED");
  });

  it("lastSeq 落后时由全量快照覆盖，不重放历史事件", () => {
    const server = new GameServer({});
    const { credential, seq } = createdRoom(server);

    const behind = recorder("conn-behind");
    server.handle(behind, envelope("session.resume", { credential, lastSeq: 0 }));

    const sync = behind.events.find((event) => event.type === "view.sync");
    expect(sync).toBeDefined();
    const syncSeq = (sync?.payload as { view: { seq: number } } | undefined)?.view.seq ?? 0;
    // 快照序号不落后于重连前的房间序号：缺口由整份投影覆盖
    expect(syncSeq).toBeGreaterThanOrEqual(seq);
    expect(seq).toBeGreaterThan(0);
    // 只补投影与座位状态，没有历史事件回放（协议 §6）
    expect(
      behind.events.every((event) => event.type === "view.sync" || event.type === "room.seatChanged"),
    ).toBe(true);
  });
});

describe("lastSeq 判定与事件回滚边界（W7-3）", () => {
  /** 带可数事件日志的房间：用来断言「被拒的重连什么都没改」。 */
  function createdRoomWithStore() {
    const store = new MemoryStore();
    const server = new GameServer({ store, now: () => T0 });
    return { server, store, ...createdRoom(server) };
  }

  it("lastSeq 恰好等于房间 seq 时正常恢复（边界只看是否领先）", () => {
    const { server, credential, seq } = createdRoomWithStore();

    const same = recorder("conn-same");
    server.handle(same, envelope("session.resume", { credential, lastSeq: seq }));

    expect(errorCount(same.events)).toBe(0);
    expect(same.events.some((event) => event.type === "view.sync")).toBe(true);
  });

  it("lastSeq 只多 1 就被拒：判定是「严格大于」而不是「大于等于」", () => {
    const { server, credential, seq } = createdRoomWithStore();

    const aheadByOne = recorder("conn-ahead-1");
    server.handle(aheadByOne, envelope("session.resume", { credential, lastSeq: seq + 1 }));

    expect(errorCode(aheadByOne.events)).toBe("E_CONFLICT");
    expect(errorReason(aheadByOne.events)).toBe("RESUME_AHEAD");
    expect(aheadByOne.events.some((event) => event.type === "view.sync")).toBe(false);
  });

  it("被拒的 resume 是只读的：不追加事件、不推进 seq、不驱逐现有连接", () => {
    const { server, store, a, roomId, credential, seq } = createdRoomWithStore();
    const before = store.count(roomId);

    const ahead = recorder("conn-ahead-ro");
    server.handle(ahead, envelope("session.resume", { credential, lastSeq: seq + 5 }));

    // 日志与序号都没被动过：拒绝不等于回滚，什么都不写
    expect(store.count(roomId)).toBe(before);
    // 原连接仍占着座位：既没被关闭，也还能继续操作（错误只会发给发起方）
    expect(a.closed).toBe(false);
    server.handle(a, { ...envelope("room.ready", { actionId: "act-boundary-ready", ready: true }), roomId });
    expect(errorCount(a.events)).toBe(0);
  });

  it("lastSeq 为负数不符合 schema，直接按 E_SCHEMA 拒绝（不进入领先判定）", () => {
    const { server, credential } = createdRoomWithStore();

    const negative = recorder("conn-negative");
    server.handle(negative, envelope("session.resume", { credential, lastSeq: -1 }));

    expect(errorCode(negative.events)).toBe("E_SCHEMA");
    expect(negative.events.some((event) => event.type === "view.sync")).toBe(false);
  });
});
