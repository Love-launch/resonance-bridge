import { describe, expect, it } from "vitest";
import type { RoleView } from "@rb/protocol";
import { bridgeCaption, bridgeVisualState, lastSpokenSignal } from "../src/bridgeVisual.js";
import type { SpokenEntry } from "../src/roomState.js";

/**
 * 桥梁视觉状态只做「投影 → 呈现」的映射。
 * 这些用例守住两件事：
 * 1. 只有服务端 `bridge.settled` 的 outcome / reasonCode 才能让桥变成成功、错位或断裂；
 * 2. 未结算的施工中不会被误判成成功。
 */
describe("桥梁视觉状态", () => {
  it("未结算：等待开工与施工中分开", () => {
    expect(bridgeVisualState("created", null)).toBe("idle");
    expect(bridgeVisualState("ready", null)).toBe("idle");
    expect(bridgeVisualState("playing", null)).toBe("building");
  });

  it("结算成功只认 built", () => {
    expect(bridgeVisualState("settled", { outcome: "built", reasonCode: "ALL_SEGMENTS_MATCH" })).toBe("built");
  });

  it("失败按 reasonCode 分成错位与断裂", () => {
    expect(bridgeVisualState("settled", { outcome: "failed", reasonCode: "SEGMENT_MISMATCH" })).toBe("mismatch");
    expect(bridgeVisualState("settled", { outcome: "failed", reasonCode: "TURNS_EXHAUSTED" })).toBe("broken");
    expect(bridgeVisualState("settled", { outcome: "failed", reasonCode: "INCOMPLETE_BRIDGE" })).toBe("broken");
  });

  it("阶段已结算但事件尚未到达时保持中性，不冒充成功", () => {
    expect(bridgeVisualState("settled", null)).toBe("settled");
    expect(bridgeVisualState("closed", null)).toBe("settled");
    expect(bridgeCaption("settled", 6)).toContain("尚未同步");
  });

  it("文案覆盖六种状态且带已确认段数", () => {
    expect(bridgeCaption("idle", 0)).toBe("河面安静 · 等待开工");
    expect(bridgeCaption("building", 2)).toBe("桥梁施工中 · 已铺设 2/6 段");
    expect(bridgeCaption("built", 6)).toBe("桥梁合龙 · 六段全部对齐");
    expect(bridgeCaption("mismatch", 6)).toContain("接缝没有对齐");
    expect(bridgeCaption("broken", 4)).toContain("桥梁断裂");
  });
});

describe("最近发言信号", () => {
  const view = {
    statementCards: [
      { id: "card-ask", kind: "question", text: "你那边看到什么？" },
      { id: "card-say", kind: "constraint", text: "第一段是石料" },
      { id: "card-echo", kind: "ack", text: "复述：第四段用钢，对吗？" },
    ],
  } as unknown as RoleView;

  const entry = (cardId?: string): SpokenEntry => ({
    from: "peer",
    mode: cardId ? "card" : "text",
    ...(cardId ? { cardId } : { text: "自由文本" }),
    turn: 1,
  });

  it("按卡片类型返回 question / constraint / ack", () => {
    expect(lastSpokenSignal(view, [entry("card-ask")])).toBe("question");
    expect(lastSpokenSignal(view, [entry("card-say")])).toBe("constraint");
    expect(lastSpokenSignal(view, [entry("card-echo")])).toBe("ack");
  });

  it("自由文本与未知卡片不触发卡片类反馈", () => {
    expect(lastSpokenSignal(view, [entry()])).toBeNull();
    expect(lastSpokenSignal(view, [entry("card-missing")])).toBeNull();
    expect(lastSpokenSignal(view, [])).toBeNull();
  });
});
