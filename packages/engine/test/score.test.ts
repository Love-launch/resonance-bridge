import { describe, expect, it } from "vitest";
import { createInitialState, joinSeat, reduce } from "../src/reduce.js";
import { computeScore } from "../src/score.js";
import type { GameState, ReduceCtx } from "../src/types.js";
import { makeContent, makeCtx, solutionSegments } from "./fixtures.js";

function playing(turns = 8): { state: GameState; ctx: ReduceCtx } {
  const content = makeContent({ turns });
  const ctx = makeCtx(content);
  let state = createInitialState("rb_room_demo01", content, { freeText: true });
  state = joinSeat(state, "a", 1);
  state = joinSeat(state, "b", 2);
  let result = reduce(state, { type: "room.ready", actor: "a", ready: true }, ctx);
  if (!result.ok) throw new Error(result.message);
  result = reduce(result.state, { type: "room.ready", actor: "b", ready: true }, ctx);
  if (!result.ok) throw new Error(result.message);
  result = reduce(result.state, { type: "room.start", actor: "a" }, ctx);
  if (!result.ok) throw new Error(result.message);
  return { state: result.state, ctx };
}

describe("计分", () => {
  it("由状态重算：全对 + 一次提问 + 一次约束 + 一次复述", () => {
    const { state, ctx } = playing();
    let current = state;
    for (const [actor, cardId] of [
      ["a", "card-ask-1"],
      ["b", "card-constraint-1"],
      ["a", "card-ack-1"],
    ] as const) {
      const result = reduce(current, { type: "comm.speak", actor, mode: "card", cardId }, ctx);
      if (!result.ok) throw new Error(result.message);
      current = result.state;
    }
    const submitted = reduce(current, { type: "bridge.submit", actor: "a", segments: solutionSegments() }, ctx);
    if (!submitted.ok) throw new Error(submitted.message);

    const score = computeScore(submitted.state, ctx.content);
    expect(score.dimensions.constraintClarity).toBe(100);
    expect(score.dimensions.informationSharing).toBeGreaterThan(0);
    expect(score.dimensions.questioning).toBeGreaterThan(0);
    expect(score.dimensions.confirmation).toBeGreaterThan(0);
    expect(score.dimensions.pacing).toBe(100);
    expect(score.total).toBe(
      Math.round(
        (score.dimensions.informationSharing +
          score.dimensions.questioning +
          score.dimensions.confirmation +
          score.dimensions.constraintClarity +
          score.dimensions.pacing) /
          5,
      ),
    );
  });

  it("答错时约束清晰度为 0，且说话越多节奏分越低", () => {
    const { state, ctx } = playing();
    const wrong = solutionSegments().map((item) => (item.index === 5 ? { ...item, choice: "clay" } : item));
    const submitted = reduce(state, { type: "bridge.submit", actor: "a", segments: wrong }, ctx);
    if (!submitted.ok) throw new Error(submitted.message);

    const score = computeScore(submitted.state, ctx.content);
    expect(score.dimensions.constraintClarity).toBe(83); // 5/6
    expect(score.dimensions.pacing).toBe(100);

    let talked = state;
    for (let i = 0; i < 8; i += 1) {
      const result = reduce(talked, { type: "comm.speak", actor: "a", mode: "text", text: `第${i + 1}句` }, ctx);
      if (!result.ok) throw new Error(result.message);
      talked = result.state;
    }
    expect(computeScore(talked, ctx.content).dimensions.pacing).toBe(80);
  });
});
