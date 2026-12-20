/**
 * 隔离断言：只要出现对方的线索文本或线索 id，就算泄漏。
 *
 * 这是架构 §5.2 的第三道闸，且**必须能变红** —— 负例由
 * `makeLeakyView` 构造，测试里专门验证它会被抓到。
 */

export interface ClueLike {
  id: string;
  text: string;
}

export interface ContentLike {
  roles: Record<"a" | "b", { clues: ClueLike[] }>;
}

/** 在序列化载荷里找出所有命中的关键词。 */
export function findLeaks(payload: string, needles: string[]): string[] {
  const hits = new Set<string>();
  for (const needle of needles) {
    if (needle.length > 0 && payload.includes(needle)) hits.add(needle);
  }
  return [...hits];
}

export function peerRole(role: "a" | "b"): "a" | "b" {
  return role === "a" ? "b" : "a";
}

/**
 * 断言投影里不含对方线索的文本与 id。
 * 抛错而不是返回布尔值：测试与 CI 里要的是一眼能看懂的失败信息。
 */
export function assertProjectionIsolation(params: {
  view: unknown;
  content: ContentLike;
  role: "a" | "b";
}): void {
  const peer = peerRole(params.role);
  const peerClues = params.content.roles[peer].clues;
  const payload = JSON.stringify(params.view);
  const leaks = findLeaks(
    payload,
    peerClues.flatMap((clue) => [clue.text, clue.id]),
  );

  if (leaks.length > 0) {
    throw new Error(`投影泄漏对方线索（role=${params.role}）：${leaks.join(" | ")}`);
  }
}
