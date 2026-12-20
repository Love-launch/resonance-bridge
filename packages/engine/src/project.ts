/**
 * 投影：从权威状态派生某个角色「应该看到的一切」。
 *
 * 这是信息隔离的**生成侧**（架构 §5.2 第二道闸）：输出里不含对方线索，
 * 也不含任何隐藏判定字段。产出前由调用方（服务端）与接收方（客户端）
 * 各自用 `parseRoleView` 校验一次。
 */

import { LABEL_AI_SIMULATED, computeViewHash, type ActionType, type RoleView } from "@rb/protocol";
import type { EngineContent, GameState, Phase, Role } from "./types.js";

const ACTIONS_BY_PHASE: Record<Phase, ActionType[]> = {
  created: ["room.ready", "room.start", "room.leave"],
  ready: ["room.ready", "room.start", "room.leave"],
  playing: ["comm.speak", "bridge.assign", "bridge.submit", "room.leave"],
  settled: ["debrief.ack", "room.leave"],
  closed: [],
};

export interface ProjectOptions {
  /** 投影对应的事件序号，由服务端维护。 */
  seq: number;
  /** 两个座位当前的连接状态，由服务端维护（引擎不感知 socket）。 */
  presence: Record<Role, boolean>;
}

export function peerOf(role: Role): Role {
  return role === "a" ? "b" : "a";
}

export function projectRoleView(
  state: GameState,
  role: Role,
  content: EngineContent,
  options: ProjectOptions,
): RoleView {
  const peer = peerOf(role);
  const choicesOf = new Map(content.bridge.segments.map((segment) => [segment.index, segment.choices]));

  const base: Omit<RoleView, "viewHash"> = {
    role,
    scene: { id: content.id, title: content.title },
    phase: state.phase,
    freeTextEnabled: state.freeTextEnabled,
    turn: state.turn,
    turnsLeft: state.turnsLeft,
    myClues: content.roles[role].clues.map((clue) => ({
      id: clue.id,
      text: clue.text,
      requiresEvidence: clue.requiresEvidence ?? false,
      ...(clue.constraint
        ? { constraint: { segment: clue.constraint.segment, choice: clue.constraint.choice } }
        : {}),
    })),
    publicSegments: state.bridge.map((segment) => ({
      index: segment.index,
      choice: segment.choice,
      status: segment.status,
      choices: choicesOf.get(segment.index) ?? [],
    })),
    peerStatus: {
      online: options.presence[peer] ?? false,
      ready: state.seats[peer]?.ready ?? false,
      ai: state.aiRole === peer,
    },
    actions: ACTIONS_BY_PHASE[state.phase],
    statementCards: content.statementCards.map((card) => ({
      id: card.id,
      kind: card.kind,
      text: card.text,
      ...(card.segments ? { segments: card.segments } : {}),
    })),
    labels: {
      aiSimulated: LABEL_AI_SIMULATED,
      simulatedNotice: content.simulatedNotice,
    },
    seq: options.seq,
  };

  return { ...base, viewHash: computeViewHash(base) };
}
