/**
 * 事件日志与回放。
 *
 * 每条事件带 `prevHash` / `eventHash`（架构 §4.2）。回放把动作重新喂给状态机，
 * 并逐条重算哈希：哈希对不上或状态对不上，都说明「同一事件流 → 同一状态」被破坏。
 *
 * 注意：`action` 只用于回放，**永远不下发客户端**（它含对方动作原文）。
 */

import { GENESIS_PREV_HASH, computeEventHash, type EventType } from "@rb/protocol";
import { reduce } from "./reduce.js";
import type { EngineAction, EngineEvent, GameState, ReduceCtx } from "./types.js";

export interface StoredEvent {
  seq: number;
  type: EventType;
  payload: unknown;
  action: EngineAction | null;
  prevHash: string;
  eventHash: string;
  createdAt: number;
}

/** 追加一条事件并计算链式哈希。 */
export function appendStoredEvent(
  log: readonly StoredEvent[],
  event: EngineEvent,
  action: EngineAction | null,
  createdAt: number,
): StoredEvent {
  const last = log.length > 0 ? log[log.length - 1] : undefined;
  const prevHash = last ? last.eventHash : GENESIS_PREV_HASH;
  const seq = last ? last.seq + 1 : 1;
  const body = { seq, type: event.type, payload: event.payload, action, createdAt };
  return {
    seq,
    type: event.type,
    payload: event.payload,
    action,
    prevHash,
    eventHash: computeEventHash(prevHash, body),
    createdAt,
  };
}

export interface ReplayDivergence {
  seq: number;
  expected: string;
  actual: string;
}

export interface ReplayResult {
  state: GameState;
  divergence: ReplayDivergence | null;
  applied: number;
}

export function replay(log: readonly StoredEvent[], initialState: GameState, ctx: ReduceCtx): ReplayResult {
  let state = initialState;
  let divergence: ReplayDivergence | null = null;
  let applied = 0;

  for (const stored of log) {
    const body = {
      seq: stored.seq,
      type: stored.type,
      payload: stored.payload,
      action: stored.action,
      createdAt: stored.createdAt,
    };
    const actual = computeEventHash(stored.prevHash, body);
    if (actual !== stored.eventHash && divergence === null) {
      divergence = { seq: stored.seq, expected: stored.eventHash, actual };
    }

    if (stored.action) {
      const result = reduce(state, stored.action, ctx);
      if (result.ok) {
        state = result.state;
        applied += 1;
      }
    }
  }

  return { state, divergence, applied };
}
