/**
 * 规则引擎陪练的测试。
 *
 * 夹具是**手写的合法投影**（过一遍 `parseRoleView`）：这样测试不依赖引擎与内容包，
 * 也就守住了 `services/ai → packages/protocol` 的单向依赖（架构 §2.1）。
 */

import { describe, expect, it } from "vitest";
import {
  LABEL_AI_SIMULATED,
  computeViewHash,
  parseRoleView,
  type RoleView,
  type StatementCard,
} from "@rb/protocol";
import { HostedCompanion, RuleCompanion, createCompanion, resolveEngine } from "../src/index.js";

const CARDS: StatementCard[] = [
  { id: "card-ask-open", kind: "question", text: "你那边看到什么？" },
  { id: "card-ask-clue", kind: "question", text: "这一段你有线索吗？" },
  { id: "card-say-1", kind: "constraint", text: "我这边第一段是石料" },
  { id: "card-say-2", kind: "constraint", text: "第二段要能弯、能被拉住" },
  { id: "card-say-3", kind: "constraint", text: "第三段是一整块平板" },
  { id: "card-echo-1", kind: "ack", text: "复述：第四段用钢，对吗？" },
];

type ViewInput = Omit<RoleView, "viewHash">;
type Segment = ViewInput["publicSegments"][number];

function segments(choiceOf: (index: number) => string | null): Segment[] {
  return [1, 2, 3, 4, 5, 6].map((index) => ({
    index,
    choice: choiceOf(index),
    status: "pending" as const,
    choices: ["stone", "sand"],
  }));
}

function makeView(overrides: Partial<ViewInput> = {}): RoleView {
  const base: ViewInput = {
    role: "a",
    scene: { id: "bridge-01", title: "涨水的河" },
    phase: "playing",
    freeTextEnabled: false,
    turn: 1,
    turnsLeft: 8,
    myClues: [
      {
        id: "clue-a-1",
        text: "第一段只有石料能承重",
        requiresEvidence: false,
        constraint: { segment: 1, choice: "stone" },
      },
    ],
    publicSegments: segments(() => null),
    peerStatus: { online: true, ready: true, ai: false },
    actions: ["comm.speak", "bridge.assign", "bridge.submit", "room.leave"],
    statementCards: CARDS,
    labels: { aiSimulated: LABEL_AI_SIMULATED, simulatedNotice: "本场景为模拟推演，用于练习沟通方式。" },
    seq: 7,
    ...overrides,
  };
  const view = { ...base, viewHash: computeViewHash(base) } as RoleView;
  const parsed = parseRoleView(view);
  if (!parsed.ok) throw new Error(`夹具投影未通过 schema：${parsed.message}`);
  return view;
}

const rule = new RuleCompanion();

describe("规则引擎陪练", () => {
  it("默认引擎是 rule，输出带固定标签与语句卡 id", () => {
    const companion = createCompanion();
    expect(companion.engine).toBe("rule");

    const reply = companion.choose(makeView());
    expect(reply).not.toBeNull();
    expect(reply?.label).toBe(LABEL_AI_SIMULATED);
    expect(reply?.move).toEqual({ mode: "card", cardId: "card-say-1" });
  });

  it("同一份投影两次选择完全一致（确定性）", () => {
    const view = makeView();
    expect(rule.choose(view)).toEqual(rule.choose(view));
  });

  it("优先补齐自己持有约束且未定的段落", () => {
    const view = makeView({
      publicSegments: segments((index) => (index <= 2 ? "stone" : null)),
      myClues: [
        {
          id: "clue-a-3",
          text: "第三段需要一整块平板",
          requiresEvidence: true,
          constraint: { segment: 3, choice: "plank" },
        },
      ],
    });
    expect(rule.choose(view)?.move).toEqual({ mode: "card", cardId: "card-say-3" });
  });

  it("卡上带 segments 时按段落精确命中，而不是按位置轮转", () => {
    const view = makeView({
      statementCards: [
        { id: "card-say-5", kind: "constraint", text: "第五段用木料", segments: [5] },
        { id: "card-say-6", kind: "constraint", text: "第六段用砌块", segments: [6] },
      ],
      myClues: [
        {
          id: "clue-a-6",
          text: "第六段砌块更稳",
          requiresEvidence: false,
          constraint: { segment: 6, choice: "brick" },
        },
      ],
    });
    expect(rule.choose(view)?.move).toEqual({ mode: "card", cardId: "card-say-6" });
  });

  it("没有可补的段落时改为提问，把信息问出来", () => {
    const reply = rule.choose(makeView({ myClues: [] }));
    // 同类卡按 id 升序，第 1 段落到第一张提问卡
    expect(reply?.move).toEqual({ mode: "card", cardId: "card-ask-clue" });
    expect(reply?.rationale).toContain("第 1 段");
  });

  it("六段都已指定时复述确认", () => {
    const reply = rule.choose(makeView({ publicSegments: segments(() => "stone") }));
    expect(reply?.move).toEqual({ mode: "card", cardId: "card-echo-1" });
  });

  it("不在可发言阶段返回 null", () => {
    for (const phase of ["created", "ready", "settled", "closed"] as const) {
      expect(rule.choose(makeView({ phase }))).toBeNull();
    }
  });

  it("回合耗尽、动作未开放或没有可用语句卡时返回 null", () => {
    expect(rule.choose(makeView({ turnsLeft: 0 }))).toBeNull();
    expect(rule.choose(makeView({ actions: ["room.leave"] }))).toBeNull();
    expect(rule.choose(makeView({ statementCards: [] }))).toBeNull();
  });

  it("只按投影判断：对方线索不进本方投影，也不会影响选择", () => {
    const view = makeView();
    const serialized = JSON.stringify(view);
    expect(serialized).not.toContain("clue-b-");
    expect(rule.choose(view)?.move).toEqual({ mode: "card", cardId: "card-say-1" });
  });
});

describe("付费档适配层", () => {
  it("hosted 引擎未接入时抛出明确错误，不静默降级", () => {
    const companion = createCompanion("hosted");
    expect(companion).toBeInstanceOf(HostedCompanion);
    expect(companion.engine).toBe("hosted");
    expect(() => companion.choose(makeView())).toThrow(/尚未接入/);
    expect(() => companion.choose(makeView())).toThrow(/密钥/);
  });

  it("AI_ENGINE 解析：缺省与空值走 rule，拼写错误直接报错", () => {
    expect(resolveEngine(undefined)).toBe("rule");
    expect(resolveEngine("  ")).toBe("rule");
    expect(resolveEngine("RULE")).toBe("rule");
    expect(resolveEngine("hosted")).toBe("hosted");
    expect(() => resolveEngine("gpt-4o")).toThrow(/AI_ENGINE/);
  });
});
