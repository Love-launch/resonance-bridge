/**
 * 会话凭证：`rb_sess_` 前缀 + 32 字符 base64url。
 *
 * 服务端只保存**摘要**（sha256），不存明文；明文只在签发时返回给客户端一次。
 */

import { createHash, randomBytes } from "node:crypto";

export function createCredential(): string {
  return `rb_sess_${randomBytes(24).toString("base64url")}`;
}

export function hashCredential(credential: string): string {
  return createHash("sha256").update(credential, "utf8").digest("hex");
}

export function credentialsMatch(candidate: string, storedHash: string): boolean {
  return hashCredential(candidate) === storedHash;
}

/** 房间标识：与协议正则 `^rb_room_[a-z0-9]{6,32}$` 一致。 */
export function newRoomId(): string {
  return `rb_room_${randomBytes(9).toString("hex")}`;
}
