import type { EngineContent, ReduceCtx } from "../src/types.js";

/** 六个段落，每段两个走法；正确答案是每段第一个。 */
export const SOLUTION: Record<number, string> = {
  1: "stone",
  2: "rope",
  3: "plank",
  4: "steel",
  5: "wood",
  6: "brick",
};

const SEGMENT_CHOICES: Record<number, string[]> = {
  1: ["stone", "sand"],
  2: ["rope", "chain"],
  3: ["plank", "beam"],
  4: ["steel", "bamboo"],
  5: ["wood", "clay"],
  6: ["brick", "ice"],
};

/** 两侧线索各自约束三个段落，任何一侧都拼不出完整解。 */
export function makeContent(overrides: Partial<EngineContent> = {}): EngineContent {
  return {
    id: "bridge-01",
    title: "涨水的河",
    contentVersion: "1.0.0",
    simulatedNotice: "本场景为模拟推演，用于练习沟通方式，不是心理咨询。",
    turns: 8,
    roles: {
      a: {
        roleLabel: "上游一侧",
        clues: [
          { id: "clue-a-1", text: "第一段只有石料能承重", constraint: { segment: 1, choice: "stone" } },
          { id: "clue-a-2", text: "第二段需要能弯曲的材料", constraint: { segment: 2, choice: "rope" } },
          { id: "clue-a-3", text: "第三段要一整块平板", requiresEvidence: true, constraint: { segment: 3, choice: "plank" } },
        ],
      },
      b: {
        roleLabel: "下游一侧",
        clues: [
          { id: "clue-b-1", text: "第四段必须最硬", constraint: { segment: 4, choice: "steel" } },
          { id: "clue-b-2", text: "第五段要轻一点的木料", constraint: { segment: 5, choice: "wood" } },
          { id: "clue-b-3", text: "第六段要用砌块", constraint: { segment: 6, choice: "brick" } },
        ],
      },
    },
    statementCards: [
      { id: "card-ask-1", kind: "question", text: "你那边看到什么？" },
      { id: "card-constraint-1", kind: "constraint", text: "我这边第三段是一整块平板" },
      { id: "card-ack-1", kind: "ack", text: "复述：第一段石料，对吗？" },
    ],
    bridge: {
      segmentCount: 6,
      segments: Object.entries(SEGMENT_CHOICES).map(([index, choices]) => ({
        index: Number(index),
        choices,
      })),
    },
    debrief: {
      prompt: "回看你们刚才的沟通方式，不用评价自己。",
      observations: [
        { dimension: "questioning", text: "你多半用提问来获取信息" },
        { dimension: "confirmation", text: "复述对方的约束可以更频繁一些" },
      ],
    },
    ...overrides,
  };
}

export function makeCtx(content: EngineContent, now = 1_766_000_000_000): ReduceCtx {
  return { now, content };
}

export function solutionSegments(): Array<{ index: number; choice: string }> {
  return Object.entries(SOLUTION).map(([index, choice]) => ({ index: Number(index), choice }));
}
