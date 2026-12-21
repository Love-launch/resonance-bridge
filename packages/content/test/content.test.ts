import { describe, expect, it } from "vitest";
import { CONTENT_DIR, listContentIds, loadAllContent, loadContent, validateDocument } from "../src/index.js";
import type { ContentDocument } from "../src/types.js";

function bundled(): ContentDocument {
  const result = loadContent("bridge-01");
  if (!result.ok) throw new Error(result.errors.join("; "));
  return result.value.document;
}

describe("内容校验", () => {
  it("仓库内所有内容都通过 schema/content-schema.json + 跨字段规则", () => {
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

  it("一方独揽超过一半线索时被拒（≥3 段必须依赖对方）", () => {
    const document = structuredClone(bundled());
    // 把 b 的第四条挪给 a：a 持有 1/2/3/4 段，b 只剩 5/6 段可解
    const stolen = document.roles.b.clues[0];
    const segment = stolen?.constraint?.segment;
    const choice = stolen?.constraint?.choice;
    if (!stolen || segment === undefined || !choice) throw new Error("fixture 缺少约束");
    document.roles.b.clues[0] = { id: stolen.id, text: stolen.text } as never;
    document.roles.a.clues.push({ id: "clue-a-extra", text: "第四段换到我这边说明", constraint: { segment, choice } });

    const result = validateDocument(document);
    expect(result.ok).toBe(false);
    expect(result.errors.join(" ")).toContain("角色 a 只有 2 段依赖对方线索");
  });
});

describe("首发五个场景", () => {
  const ids = ["bridge-01", "bridge-02", "bridge-03", "bridge-04", "bridge-05"];

  it("五个场景都在目录里且各自通过校验", () => {
    expect(listContentIds()).toEqual(ids);
    for (const id of ids) {
      const result = loadContent(id);
      expect(result.ok, `${id}: ${result.ok ? "" : result.errors.join("; ")}`).toBe(true);
    }
  });

  it("每个场景两侧都至少有 3 段必须靠对方线索才能确定", () => {
    for (const id of ids) {
      const loaded = loadContent(id);
      expect(loaded.ok).toBe(true);
      if (!loaded.ok) continue;
      const { document } = loaded.value;

      for (const role of ["a", "b"] as const) {
        const mine = new Set(
          document.roles[role].clues.flatMap((clue) => (clue.constraint ? [clue.constraint.segment] : [])),
        );
        const needed = document.bridge.segments.filter((segment) => !mine.has(segment.index)).length;
        expect(needed, `${id} 角色 ${role}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("六个段落都被覆盖，两侧线索不重叠", () => {
    for (const id of ids) {
      const loaded = loadContent(id);
      if (!loaded.ok) throw new Error(`${id}: ${loaded.errors.join("; ")}`);
      const { document } = loaded.value;
      const covered = new Set<number>();
      for (const role of ["a", "b"] as const) {
        for (const clue of document.roles[role].clues) {
          if (clue.constraint) covered.add(clue.constraint.segment);
        }
      }
      expect([...covered].sort(), `${id} 覆盖段`).toEqual([1, 2, 3, 4, 5, 6]);
    }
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
