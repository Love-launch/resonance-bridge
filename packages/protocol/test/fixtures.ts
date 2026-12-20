import type { RoleView } from "../src/schema.js";

/** 24 字符的假凭证，运行时拼接，避免仓库里出现形似真实 token 的字符串。 */
export const FAKE_CREDENTIAL = "rb_sess_" + "z".repeat(24);

export const ULID = "01JBR1DGE" + "0".repeat(17);

/** 造一份合法的 RoleView；测试里只覆盖需要变化的字段。 */
export function makeRoleView(overrides: Partial<RoleView> = {}): RoleView {
  const base: RoleView = {
    role: "a",
    scene: { id: "bridge-01", title: "涨水的河" },
    phase: "playing",
    freeTextEnabled: false,
    turn: 1,
    turnsLeft: 8,
    myClues: [
      {
        id: "clue-sea-stone",
        text: "第一段只有石料能承重",
        requiresEvidence: false,
        constraint: { segment: 1, choice: "stone" },
      },
    ],
    publicSegments: Array.from({ length: 6 }, (_, index) => ({
      index: index + 1,
      choice: null,
      status: "pending" as const,
      choices: ["stone", "sand"],
    })),
    peerStatus: { online: true, ready: true, ai: false },
    actions: ["comm.speak", "bridge.assign"],
    statementCards: [{ id: "card-ask-clue", kind: "question", text: "你那边看到什么？" }],
    labels: {
      aiSimulated: "AI 模拟，非真人",
      simulatedNotice: "本场景为模拟推演，用于练习沟通方式，不是心理咨询。",
    },
    seq: 3,
    viewHash: "0".repeat(64),
  };
  return { ...base, ...overrides };
}
