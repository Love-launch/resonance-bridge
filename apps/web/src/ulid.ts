/** 浏览器侧最小 ULID：26 字符，字典序即时间序。 */

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function ulid(now: number = Date.now()): string {
  let timePart = "";
  let rest = now;
  for (let i = 0; i < 10; i += 1) {
    timePart = (ALPHABET[rest % 32] ?? "0") + timePart;
    rest = Math.floor(rest / 32);
  }

  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  let randomPart = "";
  for (const byte of bytes) {
    randomPart += ALPHABET[byte % 32] ?? "0";
  }
  return timePart + randomPart;
}

/** 幂等键：同一动作只发一次，重试也复用同一个 id。 */
export function actionId(prefix: string): string {
  return `${prefix}-${ulid()}`;
}
