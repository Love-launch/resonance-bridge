/**
 * 桥梁视觉状态：把服务端投影与 `bridge.settled` 映射成**呈现层**状态。
 *
 * 这里不做任何局内判定，也不反推哪一段错了：
 * - 未结算时只有「施工中 / 等待开工」；
 * - 结算后只根据服务端给的 outcome 与 reasonCode 选择静态形状与动效。
 */

import type { RoleView } from "@rb/protocol";
import type { Settlement, SpokenEntry } from "./roomState.js";

export type BridgeVisualState = "idle" | "building" | "built" | "mismatch" | "broken" | "settled";

export function bridgeVisualState(phase: RoleView["phase"], settlement: Settlement | null): BridgeVisualState {
  if (settlement?.outcome === "built") return "built";
  if (settlement?.outcome === "failed") {
    // 错位与断裂是两种不同的视觉语言；具体段落仍然不暴露
    return settlement.reasonCode === "SEGMENT_MISMATCH" ? "mismatch" : "broken";
  }
  if (phase === "created" || phase === "ready") return "idle";
  if (phase === "settled" || phase === "closed") return "settled";
  return "building";
}

export function bridgeCaption(state: BridgeVisualState, placed: number, total = 6): string {
  switch (state) {
    case "idle":
      return "河面安静 · 等待开工";
    case "building":
      return `桥梁施工中 · 已铺设 ${placed}/${total} 段`;
    case "built":
      return "桥梁合龙 · 六段全部对齐";
    case "mismatch":
      return "桥面错位 · 接缝没有对齐";
    case "broken":
      return "桥梁断裂 · 本局未能合龙";
    default:
      return "已结算 · 结果尚未同步";
  }
}

export type CardSignal = "ack" | "question" | "constraint" | null;

/** 单条发言的卡片类型；自由文本没有 cardId，返回 null。 */
export function spokenSignal(view: RoleView, entry: SpokenEntry | undefined): CardSignal {
  if (!entry?.cardId) return null;
  return view.statementCards.find((card) => card.id === entry.cardId)?.kind ?? null;
}

/**
 * 最近一条发言的卡片类型。
 * 只用来触发「复述命中」与「触及隐藏需求」两处视觉反馈。
 */
export function lastSpokenSignal(view: RoleView, spoken: SpokenEntry[]): CardSignal {
  return spokenSignal(view, spoken[spoken.length - 1]);
}
