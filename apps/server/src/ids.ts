/** ULID：26 字符、字典序即时间序；用于消息 id（协议要求）。 */

import { randomBytes } from "node:crypto";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function ulid(now: number = Date.now()): string {
  let timePart = "";
  let rest = now;
  for (let i = 0; i < 10; i += 1) {
    timePart = (ALPHABET[rest % 32] ?? "0") + timePart;
    rest = Math.floor(rest / 32);
  }

  const bytes = randomBytes(16);
  let randomPart = "";
  for (const byte of bytes) {
    randomPart += ALPHABET[byte % 32] ?? "0";
  }

  return timePart + randomPart;
}

/** 房间码：排除易混淆字符（I/L/O/U），6 位大写字母或数字。 */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";

export function roomCode(bytes: Uint8Array = randomBytes(6)): string {
  let code = "";
  for (const byte of bytes) {
    code += CODE_ALPHABET[byte % CODE_ALPHABET.length] ?? "A";
  }
  return code;
}
