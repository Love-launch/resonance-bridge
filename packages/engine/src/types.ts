/**
 * 引擎的输入/输出类型。
 *
 * 这里的 `EngineContent` 是 `packages/content` 产出的场景在引擎侧的**结构性视图**：
 * 引擎不 import content 包，只依赖这个形状，从而保持「engine → protocol」单向依赖。
 */

import type { Debrief, EventType, RoleView, SettledReason } from "@rb/protocol";

export type Role = "a" | "b";
export const ROLES: readonly Role[] = ["a", "b"] as const;

export type Phase = RoleView["phase"];

export interface EngineConstraint {
  segment: number;
  choice: string;
}

export interface EngineClue {
  id: string;
  text: string;
  requiresEvidence?: boolean;
  constraint?: EngineConstraint;
}

export interface EngineStatementCard {
  id: string;
  kind: "question" | "constraint" | "ack";
  text: string;
  segments?: number[];
}

export interface EngineContent {
  id: string;
  title: string;
  contentVersion: string;
  simulatedNotice: string;
  /** 回合上限；缺省用协议常量 DEFAULT_TURNS。 */
  turns?: number;
  roles: Record<Role, { roleLabel: string; clues: EngineClue[] }>;
  statementCards: EngineStatementCard[];
  bridge: {
    segmentCount: number;
    segments: Array<{ index: number; choices: string[] }>;
  };
  debrief: Debrief;
}

export interface SeatState {
  ready: boolean;
  joinedAt: number;
}

export interface SegmentState {
  index: number;
  choice: string | null;
  status: "pending" | "confirmed";
}

export interface SpokenEntry {
  role: Role;
  mode: "card" | "text";
  cardId?: string;
  text?: string;
  turn: number;
}

export type SettlementReason = SettledReason;

export interface Settlement {
  outcome: "built" | "failed";
  reasonCode: SettlementReason;
  turn: number;
}

/**
 * 权威状态。**不含**事件序号：`seq` 属于服务端与投影，引擎不持有，
 * 这样同一状态可以由不同 `seq` 的投影描述，重放时不会因序号耦合。
 */
export interface GameState {
  roomId: string;
  contentId: string;
  /** 房间级开关：开启后双方都能发 ≤48 字自由文本（D5=C 混合沟通）。 */
  freeTextEnabled: boolean;
  /** 由 AI 陪练占据的座位；`null` 表示两座都是真人。投影据此标注「AI 模拟，非真人」。 */
  aiRole: Role | null;
  phase: Phase;
  turn: number;
  turnsLeft: number;
  seats: Record<Role, SeatState | null>;
  bridge: SegmentState[];
  spoken: SpokenEntry[];
  settlement: Settlement | null;
}

export type EngineAction =
  | { type: "room.ready"; actor: Role; ready: boolean }
  | { type: "room.start"; actor: Role }
  | { type: "room.leave"; actor: Role }
  | { type: "comm.speak"; actor: Role; mode: "card" | "text"; cardId?: string; text?: string }
  | { type: "bridge.assign"; actor: Role; segment: number; choice: string }
  | { type: "bridge.submit"; actor: Role; segments: Array<{ index: number; choice: string }> }
  | { type: "debrief.ack"; actor: Role };

export interface ReduceCtx {
  /** 调用方注入的时间；引擎不得自己读时钟。 */
  now: number;
  content: EngineContent;
}

export interface EngineEvent {
  type: EventType;
  payload: Record<string, unknown>;
}

export type ReduceResult =
  | { ok: true; state: GameState; events: EngineEvent[] }
  | {
      ok: false;
      code:
        | "E_PHASE"
        | "E_FORBIDDEN"
        | "E_NOT_FOUND"
        | "E_SCHEMA"
        | "E_CONFLICT"
        | "E_CONTENT_UNAVAILABLE"
        | "E_TEXT_DISABLED"
        | "E_TEXT_TOO_LONG";
      message: string;
    };
