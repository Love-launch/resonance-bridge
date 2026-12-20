import { describe, expect, it } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import { sha256Hex } from "../src/sha256.js";

describe("sha256", () => {
  it("命中 FIPS 180-4 标准向量", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe(
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    );
  });

  it("与 node:crypto 在随机输入上逐一对齐（含多字节与超长输入）", () => {
    const samples = [
      "共鸣之桥",
      "AI 模拟，非真人",
      "a".repeat(55),
      "b".repeat(56),
      "c".repeat(64),
      "d".repeat(1000),
      "😀".repeat(40),
    ];
    for (let i = 0; i < 20; i += 1) {
      samples.push(randomBytes(1 + i * 7).toString("base64"));
    }
    for (const sample of samples) {
      const expected = createHash("sha256").update(sample, "utf8").digest("hex");
      expect(sha256Hex(sample), `输入长度 ${sample.length}`).toBe(expected);
    }
  });
});
