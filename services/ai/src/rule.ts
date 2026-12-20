/**
 * 规则引擎陪练：离线、确定性、零费用。
 *
 * 只用 `RoleView` 里已有的字段做选择：自己的线索约束、公开的段落进度、
 * 内容下发的语句卡。不读时钟、不取随机、不做 IO，因此同一份投影永远得到同一句话。
 *
 * 它解决的是「真人对手缺位时先把协议与节奏跑通」，不是「像人一样聊天」：
 * 语句卡没有记入投影，所以同一段落在对方指定前会被反复提示 —— 这是已知且可接受的。
 */

import { LABEL_AI_SIMULATED, type RoleView, type StatementCard } from "@rb/protocol";
import type { AiCompanion, AiEngine, CompanionReply } from "./types.js";

function byId(cards: readonly StatementCard[]): StatementCard[] {
  return [...cards].sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
}

/**
 * 选卡规则，两步且都可解释：
 * 1. 卡上带 `segments` 且命中该段 → 直接用（内容作者最明确的意图）；
 * 2. 否则按段序号在同类卡里轮转（`(段 - 1) % 卡数`），确定性且与卡序一致。
 */
function pickFor(cards: readonly StatementCard[], segment: number): StatementCard | undefined {
  const targeted = cards.find((card) => card.segments?.includes(segment));
  if (targeted) return targeted;
  if (cards.length === 0) return undefined;
  return cards[(segment - 1) % cards.length];
}

function reply(card: StatementCard, rationale: string): CompanionReply {
  return { move: { mode: "card", cardId: card.id }, label: LABEL_AI_SIMULATED, rationale };
}

export class RuleCompanion implements AiCompanion {
  readonly engine: AiEngine = "rule";

  choose(view: RoleView): CompanionReply | null {
    if (view.phase !== "playing") return null;
    if (!view.actions.includes("comm.speak")) return null;
    if (view.turnsLeft <= 0) return null;

    const open = [...view.publicSegments]
      .filter((segment) => segment.choice === null)
      .sort((left, right) => left.index - right.index);
    const constraints = byId(view.statementCards.filter((card) => card.kind === "constraint"));
    const questions = byId(view.statementCards.filter((card) => card.kind === "question"));
    const acks = byId(view.statementCards.filter((card) => card.kind === "ack"));

    // 1. 我手里有约束、且该段还没定：先给条件（信息分享优先于追问）
    const mine = open.find((segment) =>
      view.myClues.some((clue) => clue.constraint?.segment === segment.index),
    );
    if (mine) {
      const card = pickFor(constraints, mine.index);
      if (card) return reply(card, `第 ${mine.index} 段我持有线索，先给出条件`);
    }

    // 2. 没有我能补的段：就最先未定的段落提问，把信息问出来
    const first = open[0];
    if (first) {
      const card = pickFor(questions, first.index);
      if (card) return reply(card, `第 ${first.index} 段还没有走法，先问对方`);
    }

    // 3. 六段都定了：复述一遍再提交，避免“以为说清了”
    const ack = acks[0];
    if (ack) return reply(ack, "六段都已指定，先复述确认再提交");

    return null;
  }
}
