/**
 * 负例夹具。
 *
 * 只证明「正常情况通过」的断言等于没有断言：这里故意造出**应该失败**的载荷，
 * 用来验证隔离断言与 strict schema 真的会红。
 */

import { computeViewHash, omitKey, type RoleView } from "@rb/protocol";
import type { ClueLike } from "./isolation.js";

function rehash(view: RoleView): RoleView {
  const base = omitKey(view as unknown as Record<string, unknown>, "viewHash");
  return { ...(base as unknown as Omit<RoleView, "viewHash">), viewHash: computeViewHash(base) };
}

/** 把对方的线索塞进本方投影：隔离断言必须抓到。 */
export function makeLeakyView(base: RoleView, peerClue: ClueLike): RoleView {
  return rehash({
    ...base,
    myClues: [...base.myClues, { id: peerClue.id, text: peerClue.text, requiresEvidence: false }],
  });
}

/** 在投影里加一个协议未定义的字段：strict schema 必须拒绝。 */
export function makeViewWithExtraField(base: RoleView, extra: Record<string, unknown>): RoleView {
  return rehash({ ...base, ...extra } as RoleView);
}
