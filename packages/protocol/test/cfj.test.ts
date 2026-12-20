import { describe, expect, it } from "vitest";
import { canonicalJson, compareCodePoints } from "../src/cfj.js";

describe("canonicalJson", () => {
  it("对象键按码点升序，且无多余空白", () => {
    expect(canonicalJson({ b: 1, a: 2, c: { z: 1, y: 2 } })).toBe('{"a":2,"b":1,"c":{"y":2,"z":1}}');
  });

  it("键顺序不同的同一对象得到同一字符串", () => {
    const left = { roomId: "rb_room_abc", seq: 2, view: { turn: 1, role: "a" } };
    const right = { view: { role: "a", turn: 1 }, seq: 2, roomId: "rb_room_abc" };
    expect(canonicalJson(left)).toBe(canonicalJson(right));
  });

  it("删除 undefined 字段，数组里的 undefined 记为 null", () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
    expect(canonicalJson([1, undefined, null])).toBe("[1,null,null]");
  });

  it("数字用最短往返表示，-0 归一为 0", () => {
    expect(canonicalJson({ n: -0, m: 1e21, k: 0.1 })).toBe('{"k":0.1,"m":1e+21,"n":0}');
  });

  it("拒绝 NaN 与 Infinity", () => {
    expect(() => canonicalJson({ n: Number.NaN })).toThrow(TypeError);
    expect(() => canonicalJson({ n: Number.POSITIVE_INFINITY })).toThrow(TypeError);
  });
});

describe("compareCodePoints", () => {
  it("按码点而非 UTF-16 码元比较", () => {
    // U+FFFF（65535）码元小于 U+1F600 的高位代理，但码点大于它
    expect(compareCodePoints("\uFFFF", "\u{1F600}")).toBeLessThan(0);
    expect(canonicalJson({ "\u{1F600}": 1, "\uFFFF": 2 })).toBe('{"\uffff":2,"😀":1}');
  });

  it("前缀短者在前", () => {
    const sorted = ["ab", "a", "abc"].sort(compareCodePoints);
    expect(sorted).toEqual(["a", "ab", "abc"]);
  });
});
