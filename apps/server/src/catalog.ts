/**
 * 场景目录：给「还没入座」的玩家挑场景用。
 *
 * 只暴露公开元数据 —— 线索、语句卡、正确答案一律不出这个模块。
 * 目录与房间是两条独立路径：目录走过 HTTP（`GET /content`），
 * 房间状态只走 WebSocket，这样目录接口无法被用来窥探任何房间。
 */

import { DEFAULT_TURNS, type ContentSummary } from "@rb/protocol";
import { loadAllContent } from "@rb/content";

/** 从内容目录读出全部场景的公开元数据；有任一场景校验失败即抛错，不静默跳过。 */
export function listContentSummaries(dir?: string): ContentSummary[] {
  const summaries: ContentSummary[] = [];

  for (const { id, result } of loadAllContent(dir)) {
    if (!result.ok) throw new Error(`场景 ${id} 未通过校验：${result.errors.join("; ")}`);
    const { document } = result.value;
    summaries.push({
      id: document.id,
      title: document.title,
      theme: document.meta.theme,
      difficulty: document.meta.difficulty,
      summary: document.meta.summary,
      turns: document.meta.turns ?? DEFAULT_TURNS,
      estimatedMinutes: document.meta.estimatedMinutes,
      simulated: true,
    });
  }

  return summaries;
}
