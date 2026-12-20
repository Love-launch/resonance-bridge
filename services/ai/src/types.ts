/**
 * AI 陪练的对外类型。
 *
 * 唯一的输入是 `RoleView`（架构 §10「输入最小化」）：与真人玩家完全同权，
 * 看不到完整局状态，也不可能看到对方的私有线索。
 */

import type { LABEL_AI_SIMULATED, RoleView } from "@rb/protocol";

/** 可选引擎。`rule` 零费用、无外部依赖；`hosted` 只有适配层。 */
export const AI_ENGINES = ["rule", "hosted"] as const;

export type AiEngine = (typeof AI_ENGINES)[number];

/** 默认引擎：规则。任何部署都不需要凭证。 */
export const DEFAULT_AI_ENGINE: AiEngine = "rule";

/** 一次陪练发言的意图，字段与协议 `comm.speak` 的 payload 对齐。 */
export type CompanionMove =
  | { readonly mode: "card"; readonly cardId: string }
  | { readonly mode: "text"; readonly text: string };

export interface CompanionReply {
  readonly move: CompanionMove;
  /** 每条输出都带固定标签，不可关闭、不可伪装（架构 §10）。 */
  readonly label: typeof LABEL_AI_SIMULATED;
  /** 这条发言的依据，只用投影里的字段；供复盘与调试。 */
  readonly rationale: string;
}

export interface AiCompanion {
  readonly engine: AiEngine;
  /** 只吃投影；当前不能或不应发言时返回 `null`。 */
  choose(view: RoleView): CompanionReply | null;
}
