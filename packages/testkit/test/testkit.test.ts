import { describe, expect, it } from "vitest";
import { parseRoleView } from "@rb/protocol";
import { loadContent } from "@rb/content";
import {
  appendStoredEvent,
  createInitialState,
  joinSeat,
  reduce,
  solutionOf,
  type EngineContent,
  type GameState,
  type ReduceCtx,
  type StoredEvent,
} from "@rb/engine";
import {
  assertDeterministicReplay,
  assertProjectionIsolation,
  findLeaks,
  makeLeakyView,
  makeViewWithExtraField,
  projectAndCheck,
} from "../src/index.js";

function loadScenario(): EngineContent {
  const loaded = loadContent("bridge-01");
  if (!loaded.ok) throw new Error(loaded.errors.join("; "));
  return loaded.value.content as unknown as EngineContent;
}

interface Run {
  content: EngineContent;
  ctx: ReduceCtx;
  state: GameState;
  log: StoredEvent[];
}

function playThrough(options: { submitWrong?: boolean } = {}): Run {
  const content = loadScenario();
  const ctx: ReduceCtx = { now: 1_766_000_000_000, content };
  let state = createInitialState("rb_room_demo01", content, { freeText: true });
  state = joinSeat(state, "a", ctx.now);
  state = joinSeat(state, "b", ctx.now);

  const script = [
    { type: "room.ready", actor: "a", ready: true },
    { type: "room.ready", actor: "b", ready: true },
    { type: "room.start", actor: "a" },
    { type: "comm.speak", actor: "a", mode: "card", cardId: "card-ask-open" },
    { type: "comm.speak", actor: "b", mode: "text", text: "我这边是第四段" },
  ] as const;

  let log: StoredEvent[] = [];
  let now = ctx.now;
  for (const action of script) {
    const result = reduce(state, action as never, ctx);
    if (!result.ok) throw new Error(`${action.type}: ${result.message}`);
    for (const event of result.events) {
      log = [...log, appendStoredEvent(log, event, action as never, (now += 1))];
    }
    state = result.state;
  }

  const solution = solutionOf(content);
  if (!solution.ok) throw new Error(solution.message);
  const segments = [...solution.bySegment.entries()].map(([index, choice]) => ({ index, choice }));
  if (options.submitWrong) {
    const first = segments[0];
    if (!first) throw new Error("空解");
    first.choice = first.choice === "stone" ? "sand" : "stone";
  }

  const submitted = reduce(state, { type: "bridge.submit", actor: "a", segments }, ctx);
  if (!submitted.ok) throw new Error(submitted.message);
  for (const event of submitted.events) {
    log = [...log, appendStoredEvent(log, event, { type: "bridge.submit", actor: "a", segments }, (now += 1))];
  }

  return { content, ctx, state: submitted.state, log };
}

describe("投影隔离", () => {
  it("真实投影在两侧都通过 schema 与隔离断言", () => {
    const { content, state } = playThrough();
    const views = projectAndCheck(state, content, { seq: 9, presence: { a: true, b: true } });

    expect(views.a.myClues).toHaveLength(3);
    expect(views.b.myClues).toHaveLength(3);
    const peerTexts = content.roles.b.clues.map((clue) => clue.text);
    const serialized = JSON.stringify(views.a);
    for (const text of peerTexts) expect(serialized).not.toContain(text);
  });

  it("把对方线索塞进投影时必须被抓到（负例必红）", () => {
    const { content, state } = playThrough();
    const views = projectAndCheck(state, content, { seq: 9, presence: { a: true, b: true } });
    const peerClue = content.roles.b.clues[0];
    if (!peerClue) throw new Error("fixture 缺少 b 侧线索");

    const leaky = makeLeakyView(views.a, peerClue);
    // 泄漏版仍然是一份「schema 合法」的投影 —— 只能靠隔离断言抓
    expect(parseRoleView(leaky).ok).toBe(true);
    expect(() => assertProjectionIsolation({ view: leaky, content, role: "a" })).toThrow(/泄漏对方线索/);
  });

  it("协议未定义的字段会被 strict schema 拒绝", () => {
    const { content, state } = playThrough();
    const views = projectAndCheck(state, content, { seq: 9, presence: { a: true, b: true } });
    const polluted = makeViewWithExtraField(views.a, { peerClues: ["偷偷塞进来的"] });
    expect(parseRoleView(polluted).ok).toBe(false);
  });

  it("findLeaks 只报告命中的关键词", () => {
    const payload = '{"text":"第一段只有石料能承重"}';
    expect(findLeaks(payload, ["石料", "砌块"])).toEqual(["石料"]);
    expect(findLeaks(payload, [])).toEqual([]);
  });
});

describe("回放与内容集成", () => {
  it("真实事件流可确定性重放", () => {
    const { ctx, state, log } = playThrough();
    const initial = createInitialState("rb_room_demo01", ctx.content, { freeText: true });
    const withSeats = joinSeat(joinSeat(initial, "a", ctx.now), "b", ctx.now);
    expect(() => assertDeterministicReplay(log, withSeats, ctx)).not.toThrow();
    expect(state.phase).toBe("settled");
    expect(state.settlement?.outcome).toBe("built");
  });

  it("篡改事件后回放断言必须失败", () => {
    const { ctx, log } = playThrough();
    const initial = joinSeat(joinSeat(createInitialState("rb_room_demo01", ctx.content, { freeText: true }), "a", ctx.now), "b", ctx.now);
    const tampered = log.map((event, index) => (index === 0 ? { ...event, payload: { ...(event.payload as object), tampered: true } } : event));
    expect(() => assertDeterministicReplay(tampered, initial, ctx)).toThrow(/分歧/);
  });

  it("内容与引擎结构兼容：六个段落都有唯一解", () => {
    const content = loadScenario();
    const solution = solutionOf(content);
    expect(solution.ok).toBe(true);
    if (!solution.ok) return;
    expect(solution.bySegment.size).toBe(content.bridge.segmentCount);
  });
});
