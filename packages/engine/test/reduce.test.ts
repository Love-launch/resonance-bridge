import { describe, expect, it } from "vitest";
import { createInitialState, joinSeat, reduce } from "../src/reduce.js";
import type { GameState, ReduceCtx } from "../src/types.js";
import { makeContent, makeCtx, solutionSegments } from "./fixtures.js";

function setup(turns = 8, freeText = false): { state: GameState; ctx: ReduceCtx } {
  const content = makeContent({ turns });
  let state = createInitialState("rb_room_demo01", content, { freeText });
  state = joinSeat(state, "a", 1);
  state = joinSeat(state, "b", 2);
  return { state, ctx: makeCtx(content) };
}

function readyBoth(state: GameState, ctx: ReduceCtx): GameState {
  const a = reduce(state, { type: "room.ready", actor: "a", ready: true }, ctx);
  if (!a.ok) throw new Error(a.message);
  const b = reduce(a.state, { type: "room.ready", actor: "b", ready: true }, ctx);
  if (!b.ok) throw new Error(b.message);
  return b.state;
}

describe("房间生命周期", () => {
  it("两人就绪后进入 ready，start 后进入 playing", () => {
    const { state, ctx } = setup();
    expect(state.phase).toBe("created");
    expect(state.seats.a?.ready).toBe(false);
    const ready = readyBoth(state, ctx);
    expect(ready.phase).toBe("ready");

    const started = reduce(ready, { type: "room.start", actor: "a" }, ctx);
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.state.phase).toBe("playing");
    expect(started.state.turn).toBe(1);
    expect(started.state.turnsLeft).toBe(8);
    expect(started.events.map((event) => event.type)).toEqual(["room.started"]);
  });

  it("未就绪时 start 被拒（E_PHASE）", () => {
    const { state, ctx } = setup();
    const result = reduce(state, { type: "room.start", actor: "a" }, ctx);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("E_PHASE");
  });

  it("未入座的角色不能操作（E_FORBIDDEN）", () => {
    const { ctx } = setup();
    const state = createInitialState("rb_room_demo01", ctx.content);
    const result = reduce(state, { type: "room.ready", actor: "a", ready: true }, ctx);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("E_FORBIDDEN");
  });

  it("两人都离开后房间关闭", () => {
    const { state, ctx } = setup();
    const left1 = reduce(state, { type: "room.leave", actor: "a" }, ctx);
    expect(left1.ok).toBe(true);
    if (!left1.ok) return;
    const left2 = reduce(left1.state, { type: "room.leave", actor: "b" }, ctx);
    expect(left2.ok).toBe(true);
    if (!left2.ok) return;
    expect(left2.state.phase).toBe("closed");
  });
});

describe("发言与回合", () => {
  it("每次发言消耗一个回合，用尽后判定 failed / TURNS_EXHAUSTED", () => {
    const { state, ctx } = setup(2, true);
    const playing = readyBoth(state, ctx);
    const started = reduce(playing, { type: "room.start", actor: "a" }, ctx);
    if (!started.ok) throw new Error(started.message);

    const first = reduce(started.state, { type: "comm.speak", actor: "a", mode: "card", cardId: "card-ask-1" }, ctx);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.state.turnsLeft).toBe(1);
    expect(first.state.spoken).toHaveLength(1);

    const second = reduce(first.state, { type: "comm.speak", actor: "b", mode: "text", text: "我这边是石料" }, ctx);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.state.phase).toBe("settled");
    expect(second.state.settlement).toEqual({ outcome: "failed", reasonCode: "TURNS_EXHAUSTED", turn: 2 });
    expect(second.events.map((event) => event.type)).toEqual(["comm.spoken", "bridge.settled", "debrief.ready"]);
  });

  it("不存在的语句卡被拒（E_SCHEMA）", () => {
    const { state, ctx } = setup();
    const started = reduce(readyBoth(state, ctx), { type: "room.start", actor: "a" }, ctx);
    if (!started.ok) throw new Error(started.message);
    const result = reduce(started.state, { type: "comm.speak", actor: "a", mode: "card", cardId: "card-nope" }, ctx);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("E_SCHEMA");
  });

  // 旁路负例：卡模式夹带 text 时，文本绝不能进状态、也不能进事件。
  it("卡模式夹带的文本被丢弃，只写入卡片", () => {
    const { state, ctx } = setup(8, true);
    const started = reduce(readyBoth(state, ctx), { type: "room.start", actor: "a" }, ctx);
    if (!started.ok) throw new Error(started.message);
    const result = reduce(
      started.state,
      { type: "comm.speak", actor: "a", mode: "card", cardId: "card-ask-1", text: "这是夹带的自由文本" },
      ctx,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const entry = result.state.spoken[0];
    expect(entry?.cardId).toBe("card-ask-1");
    expect(entry?.text).toBeUndefined();
    const event = result.events[0];
    expect(event?.type).toBe("comm.spoken");
    expect((event?.payload as { text?: string }).text).toBeUndefined();
  });

  it("超过 48 字的自由文本被拒（E_TEXT_TOO_LONG）", () => {
    const { state, ctx } = setup(8, true);
    const started = reduce(readyBoth(state, ctx), { type: "room.start", actor: "a" }, ctx);
    if (!started.ok) throw new Error(started.message);
    const result = reduce(started.state, { type: "comm.speak", actor: "a", mode: "text", text: "字".repeat(49) }, ctx);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("E_TEXT_TOO_LONG");
  });

  it("48 字刚好可以发出，且逐字计入回合", () => {
    const { state, ctx } = setup(8, true);
    const started = reduce(readyBoth(state, ctx), { type: "room.start", actor: "a" }, ctx);
    if (!started.ok) throw new Error(started.message);
    const text = "字".repeat(48);
    const result = reduce(started.state, { type: "comm.speak", actor: "a", mode: "text", text }, ctx);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.spoken[0]?.text).toBe(text);
    expect(result.state.turnsLeft).toBe(7);
  });

  it("房间未开启自由文本时，文本发言被拒（E_TEXT_DISABLED）", () => {
    const { state, ctx } = setup();
    const started = reduce(readyBoth(state, ctx), { type: "room.start", actor: "a" }, ctx);
    if (!started.ok) throw new Error(started.message);
    expect(started.state.freeTextEnabled).toBe(false);
    const result = reduce(started.state, { type: "comm.speak", actor: "a", mode: "text", text: "我这边是石料" }, ctx);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("E_TEXT_DISABLED");
  });
});

describe("桥梁判定", () => {
  function playing(turns = 8): { state: GameState; ctx: ReduceCtx } {
    const { state, ctx } = setup(turns);
    const started = reduce(readyBoth(state, ctx), { type: "room.start", actor: "a" }, ctx);
    if (!started.ok) throw new Error(started.message);
    return { state: started.state, ctx };
  }

  it("六段全对判定 built，并把段落置为 confirmed", () => {
    const { state, ctx } = playing();
    const result = reduce(state, { type: "bridge.submit", actor: "a", segments: solutionSegments() }, ctx);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.settlement?.outcome).toBe("built");
    expect(result.state.settlement?.reasonCode).toBe("ALL_SEGMENTS_MATCH");
    expect(result.state.bridge.every((segment) => segment.status === "confirmed")).toBe(true);
  });

  it("有一段不对判定 failed / SEGMENT_MISMATCH", () => {
    const { state, ctx } = playing();
    const wrong = solutionSegments().map((item) => (item.index === 3 ? { ...item, choice: "beam" } : item));
    const result = reduce(state, { type: "bridge.submit", actor: "a", segments: wrong }, ctx);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.settlement).toEqual({ outcome: "failed", reasonCode: "SEGMENT_MISMATCH", turn: 1 });
  });

  it("段落未填满判定 failed / INCOMPLETE_BRIDGE", () => {
    const { state, ctx } = playing();
    const partial = solutionSegments().slice(0, 4);
    const result = reduce(state, { type: "bridge.submit", actor: "a", segments: partial }, ctx);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.settlement?.reasonCode).toBe("INCOMPLETE_BRIDGE");
  });

  it("提交的走法不属于该段可选项时被拒（E_SCHEMA），且不结算", () => {
    const { state, ctx } = playing();
    // 第 6 段可选 ["brick", "ice"]，这里塞一个别段的合法走法：不能被当成「选错了」拿去结算
    const tampered = solutionSegments().map((item) => (item.index === 6 ? { ...item, choice: "steel" } : item));
    const result = reduce(state, { type: "bridge.submit", actor: "a", segments: tampered }, ctx);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("E_SCHEMA");
  });

  it("提交不存在的段落时被拒（E_NOT_FOUND），且不结算", () => {
    const { state, ctx } = playing();
    const tampered = [...solutionSegments(), { index: 7, choice: "stone" }];
    const result = reduce(state, { type: "bridge.submit", actor: "a", segments: tampered }, ctx);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("E_NOT_FOUND");
  });

  it("段落走法不在可选项内被拒（E_SCHEMA）", () => {
    const { state, ctx } = playing();
    const result = reduce(state, { type: "bridge.assign", actor: "a", segment: 1, choice: "ice" }, ctx);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("E_SCHEMA");
  });

  it("assign 后段落进入 pending，且事件可被校验", () => {
    const { state, ctx } = playing();
    const result = reduce(state, { type: "bridge.assign", actor: "b", segment: 4, choice: "steel" }, ctx);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const segment = result.state.bridge.find((item) => item.index === 4);
    expect(segment).toEqual({ index: 4, choice: "steel", status: "pending" });
    expect(result.events[0]).toEqual({ type: "bridge.assigned", payload: { segment: 4, status: "pending" } });
  });
});
