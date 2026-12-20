import { describe, expect, it } from "vitest";
import { appendStoredEvent, replay, type StoredEvent } from "../src/replay.js";
import { createInitialState, joinSeat, reduce } from "../src/reduce.js";
import type { EngineAction, GameState, ReduceCtx } from "../src/types.js";
import { makeContent, makeCtx, solutionSegments } from "./fixtures.js";

interface Scripted {
  state: GameState;
  log: StoredEvent[];
}

function run(actions: EngineAction[], ctx: ReduceCtx, initial: GameState): Scripted {
  let state = initial;
  let log: StoredEvent[] = [];
  let now = ctx.now;
  for (const action of actions) {
    const result = reduce(state, action, ctx);
    if (!result.ok) throw new Error(`${action.type}: ${result.message}`);
    for (const event of result.events) {
      log = [...log, appendStoredEvent(log, event, action, (now += 1))];
    }
    state = result.state;
  }
  return { state, log };
}

function baseState(ctx: ReduceCtx): GameState {
  let state = createInitialState("rb_room_demo01", ctx.content, { freeText: true });
  state = joinSeat(state, "a", 1);
  state = joinSeat(state, "b", 2);
  return state;
}

const SCRIPT: EngineAction[] = [
  { type: "room.ready", actor: "a", ready: true },
  { type: "room.ready", actor: "b", ready: true },
  { type: "room.start", actor: "a" },
  { type: "comm.speak", actor: "a", mode: "card", cardId: "card-ask-1" },
  { type: "comm.speak", actor: "b", mode: "text", text: "我这边是钢" },
  { type: "bridge.assign", actor: "b", segment: 4, choice: "steel" },
  { type: "bridge.submit", actor: "a", segments: solutionSegments() },
  { type: "debrief.ack", actor: "b" },
];

describe("回放", () => {
  it("同一事件流重放出同一状态与同一哈希链", () => {
    const ctx = makeCtx(makeContent());
    const initial = baseState(ctx);
    const { state, log } = run(SCRIPT, ctx, initial);

    expect(log.length).toBeGreaterThan(0);
    const first = replay(log, initial, ctx);
    const second = replay(log, initial, ctx);

    expect(first.divergence).toBeNull();
    expect(first.state).toEqual(state);
    expect(second.state).toEqual(first.state);
    expect(new Set(log.map((event) => event.eventHash)).size).toBe(log.length);
  });

  it("篡改任意一条事件 payload 会被链式哈希发现", () => {
    const ctx = makeCtx(makeContent());
    const initial = baseState(ctx);
    const { log } = run(SCRIPT, ctx, initial);

    const target = 2;
    const tampered = log.map((event, index) =>
      index === target ? { ...event, payload: { ...(event.payload as object), outcome: "built" } } : event,
    );

    const result = replay(tampered, initial, ctx);
    expect(result.divergence).not.toBeNull();
    expect(result.divergence?.seq).toBe(log[target]?.seq);
    expect(result.divergence?.expected).toBe(log[target]?.eventHash);
    expect(result.divergence?.actual).not.toBe(log[target]?.eventHash);
  });

  it("回放只应用带 action 的事件，服务端事件（如 room.created）不需要 action", () => {
    const ctx = makeCtx(makeContent());
    const initial = baseState(ctx);
    const serverEvent = appendStoredEvent([], { type: "room.created", payload: { code: "ABC123" } }, null, 1);
    const result = replay([serverEvent], initial, ctx);
    expect(result.applied).toBe(0);
    expect(result.state).toEqual(initial);
  });
});
