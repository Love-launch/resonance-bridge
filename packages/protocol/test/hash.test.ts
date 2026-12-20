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
   * CFJ 编码向量（W5-8，W6-4 收紧措辞）：手写样例的哈希必须永远等于这个值。
   *
   * 它冻结的是**规范化规则**——键序、数字最短表示、UTF-8、无多余空白；
   * 投影字段本身漂移不会让它变红（这里比对的是手写对象，不是真实投影）。
   * 真实 `projectRoleView()` 输出的固定值在 `packages/engine/test/project.test.ts`，
   * 两份合起来才是「跨版本可比的投影哈希」。
   */
  it("编码向量：手写投影样例如实按 CFJ 冻结", () => {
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
