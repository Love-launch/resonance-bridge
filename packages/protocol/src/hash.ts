/**
 * 双哈希：事件链哈希与投影哈希。定义见 docs/protocol.md §7.2 / §7.3。
 *
 * eventHash = SHA256( CFJ(event 去掉 eventHash) + prevHash )
 * viewHash  = SHA256( CFJ(view  去掉 viewHash) )
 */

import { canonicalJson } from "./cfj.js";
import { sha256Hex } from "./sha256.js";

/** 首条事件的 prevHash：64 个 0。 */
export const GENESIS_PREV_HASH = "0".repeat(64);

/** 计算事件链哈希。`eventWithoutHash` 不能包含 eventHash 字段。 */
export function computeEventHash(prevHash: string, eventWithoutHash: unknown): string {
  if (prevHash.length !== 64) {
    throw new Error("prevHash 必须是 64 位十六进制字符串");
  }
  return sha256Hex(canonicalJson(eventWithoutHash) + prevHash);
}

/** 计算投影哈希。`viewWithoutHash` 不能包含 viewHash 字段。 */
export function computeViewHash(viewWithoutHash: unknown): string {
  return sha256Hex(canonicalJson(viewWithoutHash));
}

/** 去掉对象中的指定键，返回浅拷贝（用于计算哈希前剥离哈希字段）。 */
export function omitKey<T extends Record<string, unknown>>(value: T, key: string): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (k !== key) copy[k] = v;
  }
  return copy;
}
