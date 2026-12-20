import { describe, expect, it } from "vitest";
import { GENESIS_PREV_HASH, computeEventHash, computeViewHash, omitKey } from "../src/hash.js";

const HEX64 = /^[0-9a-f]{64}$/;

describe("双哈希", () => {
  it("首条事件的 prevHash 是 64 个 0", () => {
    expect(GENESIS_PREV_HASH).toHaveLength(64);
    expect(GENESIS_PREV_HASH).toBe("0".repeat(64));
  });

  it("事件哈希随 prevHash 改变而改变（链式）", () => {
    const event = { seq: 1, type: "room.started", payload: { contentVersion: "1.0.0" } };
    const first = computeEventHash(GENESIS_PREV_HASH, event);
    const second = computeEventHash(first, event);
    expect(first).toMatch(HEX64);
    expect(second).toMatch(HEX64);
    expect(first).not.toBe(second);
  });

  it("投影哈希与字段顺序无关，与内容有关", () => {
    const a = { role: "a", turn: 1, turnsLeft: 8 };
    const b = { turnsLeft: 8, turn: 1, role: "a" };
    expect(computeViewHash(a)).toBe(computeViewHash(b));
    expect(computeViewHash(a)).not.toBe(computeViewHash({ ...a, turn: 2 }));
  });

  it("prevHash 长度不足时直接报错，不静默降级", () => {
    expect(() => computeEventHash("abc", {})).toThrow();
  });

  it("omitKey 浅拷贝并剥离指定键", () => {
    const view = { role: "a", viewHash: "x" };
    const stripped = omitKey(view, "viewHash");
    expect(stripped).toEqual({ role: "a" });
    expect(view.viewHash).toBe("x");
  });

  /**
   * 黄金向量（W5-8）：一份完整投影的哈希必须永远等于这个值。
   *
   * 客户端靠它判断投影有没有被中间层改过；CFJ 规则、字段顺序、编码方式
   * 任何一处漂移都会让这个值变，测试立刻红——这是跨版本互通的地基。
   */
  it("黄金向量：完整投影的 viewHash 固定", () => {
    const view = {
      role: "a",
      scene: { id: "bridge-01", title: "涨水的河" },
      phase: "playing",
      freeTextEnabled: false,
      turn: 1,
      turnsLeft: 9,
      myClues: [{ id: "clue-a-1", text: "第一段只有石料能承重", requiresEvidence: false }],
      publicSegments: Array.from({ length: 6 }, (_, index) => ({
        index: index + 1,
        choice: null,
        status: "pending",
        choices: ["stone", "sand"],
      })),
      peerStatus: { online: true, ready: true, ai: false },
      actions: ["comm.speak", "bridge.assign"],
      statementCards: [{ id: "card-ask-open", kind: "question", text: "你那边看到什么？" }],
      labels: { aiSimulated: "AI 模拟，非真人", simulatedNotice: "本场景为模拟推演，不是心理咨询。" },
      seq: 3,
    };
    expect(computeViewHash(view)).toBe(
      "71d58c1dadc4043f161f1a950ebbfa51b48765ee5ca81dd131cc9c5d6cc88906",
    );
  });
});
