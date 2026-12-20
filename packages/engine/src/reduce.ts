/**
 * 状态机：`reduce(state, action, ctx) → state | error`，并返回本步产生的事件。
 *
 * 四个约束（架构 §4.1）：不读时钟、不取随机、不做 IO、不改入参。
 */

import { DEFAULT_TURNS, MAX_FREE_TEXT_CODE_POINTS } from "@rb/protocol";
import {
  ROLES,
  type EngineAction,
  type EngineContent,
  type EngineEvent,
  type GameState,
  type Phase,
  type ReduceCtx,
  type ReduceResult,
  type Role,
  type SettlementReason,
} from "./types.js";

type Failure = Extract<ReduceResult, { ok: false }>;

function fail(code: Failure["code"], message: string): Failure {
  return { ok: false, code, message };
}

function ok(state: GameState, events: EngineEvent[] = []): ReduceResult {
  return { ok: true, state, events };
}

export interface InitialStateOptions {
  /** 是否开启自由文本；默认关闭，只用语句卡（D5=C：房间级开关）。 */
  freeText?: boolean;
}

export function createInitialState(
  roomId: string,
  content: EngineContent,
  options: InitialStateOptions = {},
): GameState {
  return {
    roomId,
    contentId: content.id,
    freeTextEnabled: options.freeText === true,
    aiRole: null,
    phase: "created",
    turn: 0,
    turnsLeft: content.turns ?? DEFAULT_TURNS,
    seats: { a: null, b: null },
    bridge: Array.from({ length: content.bridge.segmentCount }, (_, index) => ({
      index: index + 1,
      choice: null,
      status: "pending" as const,
    })),
    spoken: [],
    settlement: null,
  };
}

/** 入座。纯函数：`now` 由调用方传入。 */
export function joinSeat(state: GameState, role: Role, now: number): GameState {
  if (state.seats[role]) return state;
  return { ...state, seats: { ...state.seats, [role]: { ready: false, joinedAt: now } } };
}

/**
 * 把某个座位交给 AI 陪练：直接入座并置为已就绪（AI 不需要“点准备”），
 * 同时把 `aiRole` 记进权威状态，投影与回放都以它为准。
 */
export function seatAi(state: GameState, role: Role, now: number): GameState {
  if (state.seats[role]) return state;
  return {
    ...state,
    aiRole: role,
    seats: { ...state.seats, [role]: { ready: true, joinedAt: now } },
  };
}

export interface Solution {
  ok: true;
  bySegment: Map<number, string>;
}

/**
 * 从两侧线索的 `constraint` 推导唯一解。
 *
 * 每个段落必须恰好被一条线索约束，否则内容不可用 —— 这同时保证了
 * 「信息必须分散在两名角色手里」这一玩法前提。
 */
export function solutionOf(content: EngineContent): Solution | { ok: false; message: string } {
  const bySegment = new Map<number, string>();

  for (const role of ROLES) {
    for (const clue of content.roles[role].clues) {
      const constraint = clue.constraint;
      if (!constraint) continue;
      const segment = content.bridge.segments.find((item) => item.index === constraint.segment);
      if (!segment) {
        return { ok: false, message: `线索 ${clue.id} 指向不存在的段落 ${constraint.segment}` };
      }
      if (!segment.choices.includes(constraint.choice)) {
        return { ok: false, message: `线索 ${clue.id} 的走法 ${constraint.choice} 不在段落 ${constraint.segment} 的可选项内` };
      }
      if (bySegment.has(constraint.segment)) {
        return { ok: false, message: `段落 ${constraint.segment} 被多条线索约束` };
      }
      bySegment.set(constraint.segment, constraint.choice);
    }
  }

  for (const segment of content.bridge.segments) {
    if (!bySegment.has(segment.index)) {
      return { ok: false, message: `段落 ${segment.index} 缺少线索约束` };
    }
  }

  return { ok: true, bySegment };
}

function seatChangedEvent(state: GameState): EngineEvent {
  return {
    type: "room.seatChanged",
    payload: {
      seats: ROLES.map((role) => ({ role, ready: state.seats[role]?.ready ?? false })),
    },
  };
}

function settle(
  state: GameState,
  content: EngineContent,
  outcome: "built" | "failed",
  reasonCode: SettlementReason,
  turn: number = state.turn,
): { state: GameState; events: EngineEvent[] } {
  const next: GameState = {
    ...state,
    phase: "settled",
    settlement: { outcome, reasonCode, turn },
  };
  return {
    state: next,
    events: [
      { type: "bridge.settled", payload: { outcome, reasonCode } },
      { type: "debrief.ready", payload: { debrief: content.debrief } },
    ],
  };
}

function applyReady(state: GameState, action: Extract<EngineAction, { type: "room.ready" }>): ReduceResult {
  if (!state.seats[action.actor]) return fail("E_FORBIDDEN", "该座位尚未加入房间");
  if (state.phase !== "created" && state.phase !== "ready") return fail("E_PHASE", "当前阶段不能改变就绪状态");

  const seats = { ...state.seats, [action.actor]: { ...(state.seats[action.actor] as { ready: boolean; joinedAt: number }), ready: action.ready } };
  const bothReady = ROLES.every((role) => seats[role]?.ready === true);
  const phase: Phase = bothReady ? "ready" : "created";
  const next: GameState = { ...state, seats, phase };
  return ok(next, [seatChangedEvent(next)]);
}

function applyStart(state: GameState, action: Extract<EngineAction, { type: "room.start" }>, content: EngineContent): ReduceResult {
  if (!state.seats[action.actor]) return fail("E_FORBIDDEN", "该座位尚未加入房间");
  if (state.phase !== "ready") return fail("E_PHASE", "两名玩家都就绪后才能开始");

  const next: GameState = {
    ...state,
    phase: "playing",
    turn: 1,
    turnsLeft: content.turns ?? DEFAULT_TURNS,
  };
  return ok(next, [
    {
      type: "room.started",
      payload: {
        contentVersion: content.contentVersion,
        dealPreview: {
          clueCountA: content.roles.a.clues.length,
          clueCountB: content.roles.b.clues.length,
          segmentCount: content.bridge.segmentCount,
        },
      },
    },
  ]);
}

function applyLeave(state: GameState, action: Extract<EngineAction, { type: "room.leave" }>): ReduceResult {
  if (!state.seats[action.actor]) return ok(state);
  const seats = { ...state.seats, [action.actor]: null };
  const bothGone = ROLES.every((role) => seats[role] === null);
  const next: GameState = { ...state, seats, phase: bothGone ? "closed" : state.phase };
  return ok(next, [seatChangedEvent(next)]);
}

function applySpeak(
  state: GameState,
  action: Extract<EngineAction, { type: "comm.speak" }>,
  content: EngineContent,
): ReduceResult {
  if (!state.seats[action.actor]) return fail("E_FORBIDDEN", "该座位尚未加入房间");
  if (state.phase !== "playing") return fail("E_PHASE", "当前阶段不能发言");

  // 卡模式只认卡片：即使上游把 text 塞进来，也绝不写进状态与事件
  const freeText = action.mode === "text" ? action.text : undefined;

  if (action.mode === "card") {
    if (!action.cardId || !content.statementCards.some((card) => card.id === action.cardId)) {
      return fail("E_SCHEMA", "语句卡不存在");
    }
  } else {
    if (!state.freeTextEnabled) return fail("E_TEXT_DISABLED", "这个房间没有开启自由文本");
    const text = freeText ?? "";
    if (text.length === 0) return fail("E_SCHEMA", "自由文本不能为空");
    if (Array.from(text).length > MAX_FREE_TEXT_CODE_POINTS) {
      return fail("E_TEXT_TOO_LONG", `自由文本不得超过 ${MAX_FREE_TEXT_CODE_POINTS} 字`);
    }
  }

  const entry = {
    role: action.actor,
    mode: action.mode,
    ...(action.cardId ? { cardId: action.cardId } : {}),
    ...(freeText ? { text: freeText } : {}),
    turn: state.turn,
  };
  const spoken = [...state.spoken, entry];
  const turnsLeft = state.turnsLeft - 1;
  const next: GameState = { ...state, spoken, turnsLeft, turn: spoken.length + 1 };

  const speakEvent: EngineEvent = {
    type: "comm.spoken",
    payload: {
      // 引擎产出的是「本人视角」；服务端按接收者改写为 self / peer
      from: "self",
      mode: action.mode,
      ...(action.cardId ? { cardId: action.cardId } : {}),
      ...(freeText ? { text: freeText } : {}),
      turn: entry.turn,
    },
  };

  if (turnsLeft <= 0) {
    const settled = settle({ ...next, turnsLeft: 0 }, content, "failed", "TURNS_EXHAUSTED", entry.turn);
    return ok(settled.state, [speakEvent, ...settled.events]);
  }

  return ok(next, [speakEvent]);
}

function applyAssign(state: GameState, action: Extract<EngineAction, { type: "bridge.assign" }>, content: EngineContent): ReduceResult {
  if (!state.seats[action.actor]) return fail("E_FORBIDDEN", "该座位尚未加入房间");
  if (state.phase !== "playing") return fail("E_PHASE", "当前阶段不能指定段落");

  const segment = content.bridge.segments.find((item) => item.index === action.segment);
  if (!segment) return fail("E_NOT_FOUND", "段落不存在");
  if (!segment.choices.includes(action.choice)) return fail("E_SCHEMA", "该段落没有这个走法");

  const bridge = state.bridge.map((item) =>
    item.index === action.segment ? { ...item, choice: action.choice, status: "pending" as const } : item,
  );
  const next: GameState = { ...state, bridge };
  return ok(next, [
    {
      type: "bridge.assigned",
      payload: { segment: action.segment, status: "pending" },
    },
  ]);
}

function applySubmit(
  state: GameState,
  action: Extract<EngineAction, { type: "bridge.submit" }>,
  content: EngineContent,
): ReduceResult {
  if (!state.seats[action.actor]) return fail("E_FORBIDDEN", "该座位尚未加入房间");
  if (state.phase !== "playing") return fail("E_PHASE", "当前阶段不能提交桥梁");

  // 提交的每一项都必须落在该段自己的可选走法里：非法值不能被当成「选错了」拿去结算
  for (const item of action.segments) {
    const segment = content.bridge.segments.find((candidate) => candidate.index === item.index);
    if (!segment) return fail("E_NOT_FOUND", `段落不存在：${item.index}`);
    if (!segment.choices.includes(item.choice)) {
      return fail("E_SCHEMA", `第 ${item.index} 段没有这个走法：${item.choice}`);
    }
  }

  const submitted = new Map(action.segments.map((item) => [item.index, item.choice]));
  const solution = solutionOf(content);
  if (!solution.ok) return fail("E_CONTENT_UNAVAILABLE", solution.message);

  const bridge = state.bridge.map((item) => {
    const choice = submitted.get(item.index);
    return choice === undefined ? item : { ...item, choice, status: "pending" as const };
  });
  const applied: GameState = { ...state, bridge };

  const missing = bridge.some((item) => item.choice === null);
  if (missing) {
    const settled = settle(applied, content, "failed", "INCOMPLETE_BRIDGE");
    return ok(settled.state, settled.events);
  }

  const allMatch = bridge.every((item) => item.choice === solution.bySegment.get(item.index));
  if (!allMatch) {
    const settled = settle(applied, content, "failed", "SEGMENT_MISMATCH");
    return ok(settled.state, settled.events);
  }

  const confirmed: GameState = {
    ...applied,
    bridge: bridge.map((item) => ({ ...item, status: "confirmed" as const })),
  };
  const settled = settle(confirmed, content, "built", "ALL_SEGMENTS_MATCH");
  return ok(settled.state, settled.events);
}

/**
 * 复盘已读只是客户端标记，不构成权威状态（回放不需要它）。
 * 因此这里只校验阶段，不产生状态变化、也不产生事件。
 */
function applyDebriefAck(state: GameState, action: Extract<EngineAction, { type: "debrief.ack" }>): ReduceResult {
  if (!state.seats[action.actor]) return fail("E_FORBIDDEN", "该座位尚未加入房间");
  if (state.phase !== "settled") return fail("E_PHASE", "复盘尚未可用");
  return ok(state);
}

export function reduce(state: GameState, action: EngineAction, ctx: ReduceCtx): ReduceResult {
  switch (action.type) {
    case "room.ready":
      return applyReady(state, action);
    case "room.start":
      return applyStart(state, action, ctx.content);
    case "room.leave":
      return applyLeave(state, action);
    case "comm.speak":
      return applySpeak(state, action, ctx.content);
    case "bridge.assign":
      return applyAssign(state, action, ctx.content);
    case "bridge.submit":
      return applySubmit(state, action, ctx.content);
    case "debrief.ack":
      return applyDebriefAck(state, action);
    default: {
      const exhaustive: never = action;
      return fail("E_SCHEMA", `未知动作：${JSON.stringify(exhaustive)}`);
    }
  }
}
