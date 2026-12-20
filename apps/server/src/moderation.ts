/**
 * 入站审核：在**事件生成之前**拦下不该进入房间记录的内容。
 *
 * 只做三件事：挡住站外联系方式、挡住明确的人身攻击、挡住整段空白。
 * 不做语义审查、不做情绪判断 —— 规则越宽，越容易误伤正常表达。
 *
 * 命中一律回同一个中性文案（协议 `E_TEXT_REJECTED` 的固定说法）：
 * 不指责玩家、不说明命中了哪一条、不公开规则细节，避免被拿来逐条试探边界。
 * 审核对两个座位**对称**执行：没有任何一方享有豁免。
 */

export type ModerationReason = "blank" | "contact" | "harassment";

export type ModerationResult = { ok: true } | { ok: false; reason: ModerationReason };

/** 站外联系方式：一旦放行，练习就会滑向私下联络，也绕开了房间内的一切约束。 */
const CONTACT_PATTERNS: readonly RegExp[] = [
  /https?:\/\//i,
  /www\./i,
  /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i,
  /\d{7,}/,
  /(微信|wechat|vx|v信|qq|telegram|whatsapp|line)\s*[:：]?\s*[a-z0-9_-]{3,}/i,
];

/** 明确的人身攻击。只收极少数不含歧义的词，避免把「笨」「慢」这类正常自述误判。 */
const HARASSMENT_TERMS: readonly string[] = ["傻逼", "去死", "智障", "废物"];

/** 去掉零宽字符与首尾空白，避免用不可见字符绕过。 */
function normalize(raw: string): string {
  return raw.replace(/[\u200b-\u200d\ufeff]/g, "").trim();
}

export function moderateText(raw: string): ModerationResult {
  const text = normalize(raw);
  if (text.length === 0) return { ok: false, reason: "blank" };

  const lower = text.toLowerCase();
  if (CONTACT_PATTERNS.some((pattern) => pattern.test(lower))) {
    return { ok: false, reason: "contact" };
  }
  if (HARASSMENT_TERMS.some((term) => lower.includes(term))) {
    return { ok: false, reason: "harassment" };
  }

  return { ok: true };
}
