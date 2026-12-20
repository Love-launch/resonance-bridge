import { describe, expect, it } from "vitest";
import { computeViewHash, omitKey, parseRoleView } from "@rb/protocol";
import { createInitialState, joinSeat, reduce, seatAi } from "../src/reduce.js";
import { projectRoleView } from "../src/project.js";
import type { GameState, ReduceCtx } from "../src/types.js";
import { makeContent, makeCtx } from "./fixtures.js";

function playingState(turns = 8): { state: GameState; ctx: ReduceCtx } {
  const content = makeContent({ turns });
  let state = createInitialState("rb_room_demo01", content);
  state = joinSeat(state, "a", 1);
  state = joinSeat(state, "b", 2);
  const ctx = makeCtx(content);
  let result = reduce(state, { type: "room.ready", actor: "a", ready: true }, ctx);
  if (!result.ok) throw new Error(result.message);
  result = reduce(result.state, { type: "room.ready", actor: "b", ready: true }, ctx);
  if (!result.ok) throw new Error(result.message);
  result = reduce(result.state, { type: "room.start", actor: "a" }, ctx);
  if (!result.ok) throw new Error(result.message);
  return { state: result.state, ctx };
}

describe("投影", () => {
  it("只含本方线索，不含对方任何线索文本", () => {
    const { state, ctx } = playingState();
    const viewA = projectRoleView(state, "a", ctx.content, { seq: 5, presence: { a: true, b: true } });
    const viewB = projectRoleView(state, "b", ctx.content, { seq: 5, presence: { a: true, b: true } });

    const aTexts = viewA.myClues.map((clue) => clue.text);
    const bTexts = viewB.myClues.map((clue) => clue.text);
    expect(aTexts).toHaveLength(3);
    expect(bTexts).toHaveLength(3);
    for (const text of bTexts) expect(aTexts).not.toContain(text);

    const serialized = JSON.stringify(viewA);
    for (const text of bTexts) expect(serialized).not.toContain(text);
    // 对方线索的结构性约束也不得出现
    for (const clue of ctx.content.roles.b.clues) {
      expect(serialized).not.toContain(clue.id);
    }
  });

  it("投影本身通过协议 schema 校验，且 viewHash 可重算", () => {
    const { state, ctx } = playingState();
    const view = projectRoleView(state, "a", ctx.content, { seq: 7, presence: { a: true, b: false } });

    const parsed = parseRoleView(view);
    expect(parsed.ok, parsed.ok ? "" : parsed.message).toBe(true);
    expect(view.viewHash).toBe(computeViewHash(omitKey(view, "viewHash")));
    expect(view.seq).toBe(7);
    expect(view.peerStatus).toEqual({ online: false, ready: true, ai: false });
    expect(view.labels.aiSimulated).toBe("AI 模拟，非真人");
    // 默认房间不开启自由文本：投影里必须如实反映，界面才能只开放语句卡
    expect(view.freeTextEnabled).toBe(false);
  });

  it("同一状态与同一 seq 的投影稳定（哈希相同），seq 变化则哈希变化", () => {
    const { state, ctx } = playingState();
    const one = projectRoleView(state, "b", ctx.content, { seq: 3, presence: { a: true, b: true } });
    const two = projectRoleView(state, "b", ctx.content, { seq: 3, presence: { a: true, b: true } });
    const three = projectRoleView(state, "b", ctx.content, { seq: 4, presence: { a: true, b: true } });
    expect(one.viewHash).toBe(two.viewHash);
    expect(one.viewHash).not.toBe(three.viewHash);
  });

  it("黄金向量：真实投影的 viewHash 固定（与 projectRoleView 实际输出比对）", () => {
    const { state, ctx } = playingState();
    const view = projectRoleView(state, "a", ctx.content, { seq: 7, presence: { a: true, b: false } });
    // 冻结的是**真实投影**，不是手写样例：投影字段或 CFJ 规则任一漂移都会变红。
    expect(view.viewHash).toBe("33c71a5005771ee086c9e1c01a3964bae3ca97ee990a4c00ba4fff688cc0172f");
    // 同一输入重算必须逐位相同，否则上面的固定值没有意义
    const again = projectRoleView(state, "a", ctx.content, { seq: 7, presence: { a: true, b: false } });
    expect(again.viewHash).toBe(view.viewHash);
  });

  it("可执行动作随阶段变化", () => {
    const { state, ctx } = playingState();
    const created = projectRoleView(createInitialState("rb_room_demo01", ctx.content), "a", ctx.content, {
      seq: 1,
      presence: { a: true, b: false },
    });
    expect(created.actions).toEqual(["room.ready", "room.start", "room.leave"]);

    const playing = projectRoleView(state, "a", ctx.content, { seq: 2, presence: { a: true, b: true } });
    expect(playing.actions).toContain("bridge.submit");
  });

  it("AI 座位入座即就绪，并在投影里带上 ai 标记", () => {
    const content = makeContent();
    let state = createInitialState("rb_room_demo01", content);
    state = joinSeat(state, "a", 1);
    state = seatAi(state, "b", 2);

    expect(state.aiRole).toBe("b");
    expect(state.seats.b?.ready).toBe(true);

    const view = projectRoleView(state, "a", content, { seq: 1, presence: { a: true, b: true } });
    expect(view.peerStatus).toEqual({ online: true, ready: true, ai: true });
    expect(view.freeTextEnabled).toBe(false);
    expect(parseRoleView(view).ok).toBe(true);
  });
});
