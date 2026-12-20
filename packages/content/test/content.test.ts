import { describe, expect, it } from "vitest";
import { CONTENT_DIR, listContentIds, loadAllContent, loadContent, validateDocument } from "../src/index.js";
import type { ContentDocument } from "../src/types.js";

function bundled(): ContentDocument {
  const result = loadContent("bridge-01");
  if (!result.ok) throw new Error(result.errors.join("; "));
  return result.value.document;
}

describe("内容校验", () => {
  it("仓库内所有内容都通过 docs/content-schema.json + 跨字段规则", () => {
    expect(listContentIds()).toContain("bridge-01");
    for (const { id, result } of loadAllContent()) {
      expect(result.ok, `${id}: ${result.ok ? "" : result.errors.join("; ")}`).toBe(true);
    }
  });

  it("缺少 simulated=true 时被拒", () => {
    const document = structuredClone(bundled()) as unknown as Record<string, unknown>;
    document.simulated = false;
    const result = validateDocument(document);
    expect(result.ok).toBe(false);
    expect(result.errors.join(" ")).toContain("/simulated");
  });

  it("同一段落被两条线索约束时被拒", () => {
    const document = structuredClone(bundled());
    const second = document.roles.b.clues[0];
    if (!second) throw new Error("fixture 缺少 b 侧线索");
    second.constraint = { segment: 1, choice: "stone" };
    const result = validateDocument(document);
    expect(result.ok).toBe(false);
    expect(result.errors.join(" ")).toContain("段落 1 被多条线索约束");
  });

  it("线索文本同时出现在两侧时被拒（隔离底线）", () => {
    const document = structuredClone(bundled());
    const aText = document.roles.a.clues[0]?.text;
    if (!aText) throw new Error("fixture 缺少 a 侧线索");
    document.roles.b.clues[0] = { ...document.roles.b.clues[0], text: aText } as never;
    const result = validateDocument(document);
    expect(result.ok).toBe(false);
    expect(result.errors.join(" ")).toContain("同时出现在两侧");
  });

  it("走法不在可选项内时被拒", () => {
    const document = structuredClone(bundled());
    const clue = document.roles.a.clues[0];
    if (!clue?.constraint) throw new Error("fixture 缺少约束");
    clue.constraint = { segment: 1, choice: "ice" };
    const result = validateDocument(document);
    expect(result.ok).toBe(false);
    expect(result.errors.join(" ")).toContain("不在段落 1 的可选项内");
  });
});

describe("加载与结构映射", () => {
  it("bridge-01 映射为引擎侧结构", () => {
    const result = loadContent("bridge-01");
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const content = result.value.content;
    expect(content.id).toBe("bridge-01");
    expect(content.contentVersion).toBe("1.0.0");
    expect(content.simulatedNotice).toBe(result.value.document.meta.notice);
    expect(content.turns).toBe(10);
    expect(content.roles.a.clues).toHaveLength(3);
    expect(content.roles.b.clues).toHaveLength(3);
    expect(content.bridge.segmentCount).toBe(6);
    expect(content.bridge.segments).toHaveLength(6);
    expect(content.debrief.observations).toHaveLength(3);
    // 两侧线索互不相同
    const aIds = new Set(content.roles.a.clues.map((clue) => clue.id));
    for (const clue of content.roles.b.clues) expect(aIds.has(clue.id)).toBe(false);
  });

  it("找不到内容时返回错误而不是抛异常", () => {
    const result = loadContent("bridge-404");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]).toContain("找不到内容文件");
  });

  it("内容目录里至少有一个场景，且 SIMULATED 声明齐全", () => {
    expect(CONTENT_DIR.endsWith("/content/")).toBe(true);
    const document = bundled();
    expect(document.simulated).toBe(true);
    expect(document.meta.notice).toContain("模拟推演");
    expect(document.meta.notice).toContain("不是心理咨询");
  });
});
