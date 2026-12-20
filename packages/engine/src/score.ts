/**
 * 计分：**完全由状态（即事件日志）重算**，不存储中间分数（架构 §3.1）。
 *
 * 五个维度都在 0~100，`total` 是五者均值取整。公式写在这里而不是散在实现中，
 * 也写在 packages/engine/README.md，便于对照。
 */

import { ROLES } from "./types.js";
import type { EngineContent, GameState } from "./types.js";
import { solutionOf } from "./reduce.js";

export interface Score {
  dimensions: {
    informationSharing: number;
    questioning: number;
    constraintClarity: number;
    confirmation: number;
    pacing: number;
  };
  total: number;
}

function clamp100(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function computeScore(state: GameState, content: EngineContent): Score {
  const counts = { question: 0, constraint: 0, ack: 0 };
  for (const entry of state.spoken) {
    if (entry.mode !== "card" || !entry.cardId) continue;
    const card = content.statementCards.find((item) => item.id === entry.cardId);
    if (card) counts[card.kind] += 1;
  }

  const segmentCount = Math.max(1, content.bridge.segmentCount);
  const solution = solutionOf(content);
  let matched = 0;
  if (solution.ok) {
    matched = state.bridge.filter((item) => item.choice === solution.bySegment.get(item.index)).length;
  }

  const turnsUsed = state.spoken.length;
  const informationSharing = clamp100((counts.constraint / segmentCount) * 100);
  const questioning = clamp100((counts.question / segmentCount) * 100);
  const confirmation = clamp100((counts.ack / segmentCount) * 100);
  const constraintClarity = clamp100((matched / segmentCount) * 100);
  const pacing = clamp100(100 - Math.max(0, turnsUsed - segmentCount) * 10);

  const total = clamp100(
    (informationSharing + questioning + confirmation + constraintClarity + pacing) / 5,
  );

  return {
    dimensions: { informationSharing, questioning, confirmation, constraintClarity, pacing },
    total,
  };
}

/** 每位角色各自「说」了几次，用于复盘展示（不用于判定）。 */
export function spokenCounts(state: GameState): Record<"a" | "b", number> {
  const counts: Record<"a" | "b", number> = { a: 0, b: 0 };
  for (const entry of state.spoken) {
    if (ROLES.includes(entry.role)) counts[entry.role] += 1;
  }
  return counts;
}
