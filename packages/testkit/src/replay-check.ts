/**
 * 回放断言：同一事件流两次重放必须逐字段一致，且链上没有分歧。
 */

import { replay, type ReduceCtx, type StoredEvent } from "@rb/engine";
import type { GameState } from "@rb/engine";

export function assertDeterministicReplay(
  log: readonly StoredEvent[],
  initialState: GameState,
  ctx: ReduceCtx,
): void {
  const first = replay(log, initialState, ctx);
  const second = replay(log, initialState, ctx);

  if (first.divergence) {
    throw new Error(
      `事件链在第 ${first.divergence.seq} 条分歧：期望 ${first.divergence.expected}，实得 ${first.divergence.actual}`,
    );
  }

  const left = JSON.stringify(first.state);
  const right = JSON.stringify(second.state);
  if (left !== right) {
    throw new Error("同一事件流两次重放得到不同状态");
  }

  const original = JSON.stringify(initialState);
  if (original === left && log.length > 0) {
    throw new Error("事件流没有改变状态，回放断言失去了意义");
  }
}
