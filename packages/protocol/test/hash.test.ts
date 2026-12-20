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
});
