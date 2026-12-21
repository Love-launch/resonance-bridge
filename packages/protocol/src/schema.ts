/**
 * 协议 schema（Zod）。字段定义以 docs/protocol.md 为准，两侧共用。
 *
 * 所有对象都是 strict：未知字段直接拒绝，不做宽容解析。
 */

import { z } from "zod";
import {
  ACTION_TYPES,
  CONFLICT_REASONS,
  ERROR_CODES,
  LABEL_AI_SIMULATED,
  MAX_FREE_TEXT_CODE_POINTS,
  PROTOCOL_VERSION,
  SEGMENT_COUNT,
} from "./constants.js";

const ulid = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, "必须是 ULID");
const roomId = z.string().regex(/^rb_room_[a-z0-9]{6,32}$/, "房间标识格式不合法");
const roomCode = z.string().regex(/^[A-Z0-9]{6}$/, "房间码为 6 位大写字母或数字");
const credential = z.string().regex(/^rb_sess_[A-Za-z0-9_-]{20,}$/, "会话凭证格式不合法");
const hashHex = z.string().regex(/^[0-9a-f]{64}$/, "哈希必须是 64 位小写十六进制");
const displayName = z.string().min(1).max(20);
const actionId = z.string().min(8).max(64);
const segmentIndex = z.number().int().min(1).max(SEGMENT_COUNT);
const choiceKey = z.string().regex(/^[a-z0-9-]{2,24}$/, "段落走法标识不合法");
const contentId = z.string().regex(/^[a-z0-9][a-z0-9-]{2,63}$/, "内容标识不合法");
const freeText = z.string().min(1).superRefine((value, ctx) => {
  if (Array.from(value).length > MAX_FREE_TEXT_CODE_POINTS) {
    // 带上稳定错误码：超长是玩家最常撞到的拒绝，不该混在 `E_SCHEMA` 里
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `自由文本不得超过 ${MAX_FREE_TEXT_CODE_POINTS} 字`,
      params: { code: "E_TEXT_TOO_LONG" },
    });
  }
});

const envelope = {
  v: z.literal(PROTOCOL_VERSION),
  id: ulid,
  ts: z.number().int().nonnegative(),
  roomId: roomId.optional(),
  seq: z.number().int().positive().optional(),
};

/* ------------------------------------------------------------------ */
/* 投影结构                                                            */
/* ------------------------------------------------------------------ */

export const clueConstraintSchema = z.strictObject({
  segment: segmentIndex,
  choice: choiceKey,
});

export const clueSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,31}$/),
  text: z.string().min(4).max(80),
  requiresEvidence: z.boolean(),
  constraint: clueConstraintSchema.optional(),
});

export const statementCardSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,31}$/),
  kind: z.enum(["question", "constraint", "ack"]),
  text: z.string().min(2).max(40),
  segments: z.array(segmentIndex).min(1).max(SEGMENT_COUNT).optional(),
});

export const publicSegmentSchema = z.strictObject({
  index: segmentIndex,
  choice: choiceKey.nullable(),
  status: z.enum(["pending", "confirmed"]),
  /** 该段可选走法。属于公开信息：没有它客户端无法提交桥梁。 */
  choices: z.array(choiceKey).min(1).max(6),
});

export const peerStatusSchema = z.strictObject({
  online: z.boolean(),
  ready: z.boolean(),
  /** 该座位由 AI 陪练占据；界面必须据此常驻「AI 模拟，非真人」标识。 */
  ai: z.boolean(),
});

export const roleViewLabelsSchema = z.strictObject({
  aiSimulated: z.literal(LABEL_AI_SIMULATED),
  simulatedNotice: z.string().min(8),
});

/** 当前房间所用的场景；只含公开元数据，不含任何线索。 */
export const sceneSchema = z.strictObject({
  id: contentId,
  title: z.string().min(2).max(40),
});

export const roleViewSchema = z.strictObject({
  role: z.enum(["a", "b"]),
  scene: sceneSchema,
  phase: z.enum(["created", "ready", "playing", "settled", "closed"]),
  /** 本房间是否开启自由文本；关闭时界面只开放语句卡。 */
  freeTextEnabled: z.boolean(),
  turn: z.number().int().nonnegative(),
  turnsLeft: z.number().int().nonnegative(),
  myClues: z.array(clueSchema).max(12),
  publicSegments: z.array(publicSegmentSchema).length(SEGMENT_COUNT),
  peerStatus: peerStatusSchema,
  actions: z.array(z.enum(ACTION_TYPES)),
  statementCards: z.array(statementCardSchema),
  labels: roleViewLabelsSchema,
  seq: z.number().int().positive(),
  viewHash: hashHex,
});

export type RoleView = z.infer<typeof roleViewSchema>;
export type Clue = z.infer<typeof clueSchema>;
export type StatementCard = z.infer<typeof statementCardSchema>;
export type PublicSegment = z.infer<typeof publicSegmentSchema>;
export type Scene = z.infer<typeof sceneSchema>;

/* ------------------------------------------------------------------ */
/* 内容目录（HTTP `GET /content`）                                     */
/* ------------------------------------------------------------------ */

/**
 * 场景选择界面需要的**公开**元数据。
 *
 * 刻意不含线索、语句卡与正确答案：目录接口是给还没入座的玩家看的，
 * 泄漏任何判定用字段都会让信息隔离失效。
 */
export const contentSummarySchema = z.strictObject({
  id: contentId,
  title: z.string().min(2).max(40),
  theme: z.string().min(2).max(12),
  difficulty: z.enum(["入门", "进阶", "挑战"]),
  summary: z.string().min(8).max(40),
  turns: z.number().int().min(4).max(20),
  estimatedMinutes: z.number().int().min(5).max(30),
  simulated: z.literal(true),
});

export const contentListSchema = z.strictObject({
  items: z.array(contentSummarySchema).min(1).max(20),
});

export type ContentSummary = z.infer<typeof contentSummarySchema>;
export type ContentList = z.infer<typeof contentListSchema>;

/* ------------------------------------------------------------------ */
/* 动作（客户端 → 服务端）                                             */
/* ------------------------------------------------------------------ */

const withActionId = { actionId };

export const actionMessageSchema = z.discriminatedUnion("type", [
  z.strictObject({
    ...envelope,
    type: z.literal("room.create"),
    payload: z.strictObject({
      ...withActionId,
      contentId,
      displayName,
      /** 房间级开关：开启后双方都能发 ≤48 字自由文本；默认关闭，只用语句卡。 */
      freeText: z.boolean().optional(),
      /** 与规则陪练开局：对手座位由 AI 占据，且始终标注「AI 模拟，非真人」。 */
      withAi: z.boolean().optional(),
    }),
  }),
  z.strictObject({
    ...envelope,
    type: z.literal("room.join"),
    payload: z.strictObject({ ...withActionId, code: roomCode, displayName }),
  }),
  z.strictObject({
    ...envelope,
    type: z.literal("room.leave"),
    payload: z.strictObject({ ...withActionId }),
  }),
  z.strictObject({
    ...envelope,
    type: z.literal("room.ready"),
    payload: z.strictObject({ ...withActionId, ready: z.boolean() }),
  }),
  z.strictObject({
    ...envelope,
    type: z.literal("room.start"),
    payload: z.strictObject({ ...withActionId }),
  }),
  z.strictObject({
    ...envelope,
    type: z.literal("session.resume"),
    payload: z.strictObject({ credential, lastSeq: z.number().int().nonnegative() }),
  }),
  z.strictObject({
    ...envelope,
    type: z.literal("comm.speak"),
    payload: z
      .strictObject({
        ...withActionId,
        mode: z.enum(["card", "text"]),
        cardId: z.string().min(2).max(32).optional(),
        text: freeText.optional(),
      })
      // 两种模式互斥：card 只能带 cardId，text 只能带 text。
      // 卡模式夹带 text 曾是一条旁路——服务端只按 mode 审核，文本便绕过审核进了房间记录。
      .refine(
        (payload) =>
          payload.mode === "card"
            ? payload.cardId !== undefined && payload.text === undefined
            : payload.text !== undefined && payload.cardId === undefined,
        { message: "card 模式只能带 cardId，text 模式只能带 text" },
      ),
  }),
  z.strictObject({
    ...envelope,
    type: z.literal("bridge.assign"),
    payload: z.strictObject({ ...withActionId, segment: segmentIndex, choice: choiceKey }),
  }),
  z.strictObject({
    ...envelope,
    type: z.literal("bridge.submit"),
    payload: z
      .strictObject({
        ...withActionId,
        segments: z.array(z.strictObject({ index: segmentIndex, choice: choiceKey })).length(SEGMENT_COUNT),
      })
      .refine((payload) => new Set(payload.segments.map((s) => s.index)).size === SEGMENT_COUNT, {
        message: "六个段落必须各出现一次",
      }),
  }),
  z.strictObject({
    ...envelope,
    type: z.literal("debrief.ack"),
    payload: z.strictObject({ ...withActionId }),
  }),
]);

export type ClientAction = z.infer<typeof actionMessageSchema>;
export type ActionMessage = ClientAction;
export type ActionPayloadOf<T extends ClientAction["type"]> = Extract<ClientAction, { type: T }>["payload"];

/* ------------------------------------------------------------------ */
/* 事件（服务端 → 客户端）                                             */
/* ------------------------------------------------------------------ */

export const debriefSchema = z.strictObject({
  prompt: z.string().min(8).max(120),
  observations: z
    .array(
      z.strictObject({
        dimension: z.enum([
          "information-sharing",
          "questioning",
          "constraint-clarity",
          "confirmation",
          "pacing",
        ]),
        text: z.string().min(8).max(120),
      }),
    )
    .min(2)
    .max(6),
});

export const errorPayloadSchema = z.strictObject({
  code: z.enum(ERROR_CODES),
  message: z.string().min(1).max(200),
  actionId: z.string().min(8).max(64).optional(),
  /** 仅 `E_CONFLICT` 使用：区分「被顶号」「需重新加入」「换个 actionId 重发」。 */
  reason: z.enum(CONFLICT_REASONS).optional(),
});

export const serverEventSchema = z.discriminatedUnion("type", [
  z.strictObject({
    ...envelope,
    type: z.literal("room.created"),
    payload: z.strictObject({ code: roomCode, roomId, credential }),
  }),
  z.strictObject({
    ...envelope,
    type: z.literal("room.joined"),
    payload: z.strictObject({ role: z.enum(["a", "b"]), seatCount: z.number().int().min(1).max(2), credential }),
  }),
  z.strictObject({
    ...envelope,
    type: z.literal("room.seatChanged"),
    payload: z.strictObject({
      seats: z
        .array(
          z.strictObject({
            role: z.enum(["a", "b"]),
            ready: z.boolean(),
            online: z.boolean(),
          }),
        )
        .max(2),
    }),
  }),
  z.strictObject({
    ...envelope,
    type: z.literal("room.started"),
    payload: z.strictObject({
      contentVersion: z.string().min(1),
      dealPreview: z.strictObject({
        clueCountA: z.number().int().min(0),
        clueCountB: z.number().int().min(0),
        segmentCount: z.number().int().min(1),
      }),
    }),
  }),
  z.strictObject({
    ...envelope,
    type: z.literal("comm.spoken"),
    payload: z
      .strictObject({
        from: z.enum(["self", "peer"]),
        mode: z.enum(["card", "text"]),
        cardId: z.string().min(2).max(32).optional(),
        text: z.string().min(1).max(MAX_FREE_TEXT_CODE_POINTS).optional(),
        turn: z.number().int().nonnegative(),
      })
      // 防御纵深：卡模式的发言事件不带 text。引擎已经只写卡片文案，
      // 这里再挡一次——事件是下发给客户端的最终形态，不该存在「卡模式 + 文本」这种组合。
      .refine((payload) => payload.mode !== "card" || payload.text === undefined, {
        message: "card 模式的发言事件不得携带 text",
      }),
  }),
  z.strictObject({
    ...envelope,
    type: z.literal("bridge.assigned"),
    payload: z.strictObject({ segment: segmentIndex, status: z.enum(["pending", "confirmed"]) }),
  }),
  z.strictObject({
    ...envelope,
    type: z.literal("bridge.settled"),
    payload: z.strictObject({
      outcome: z.enum(["built", "failed"]),
      reasonCode: z.enum(["ALL_SEGMENTS_MATCH", "SEGMENT_MISMATCH", "TURNS_EXHAUSTED", "INCOMPLETE_BRIDGE"]),
    }),
  }),
  z.strictObject({
    ...envelope,
    type: z.literal("debrief.ready"),
    payload: z.strictObject({ debrief: debriefSchema }),
  }),
  z.strictObject({
    ...envelope,
    type: z.literal("view.sync"),
    payload: z.strictObject({ view: roleViewSchema }),
  }),
  z.strictObject({
    ...envelope,
    type: z.literal("view.patch"),
    payload: z.strictObject({ view: roleViewSchema }),
  }),
  z.strictObject({
    ...envelope,
    type: z.literal("error"),
    payload: errorPayloadSchema,
  }),
]);

export type ServerEvent = z.infer<typeof serverEventSchema>;
export type ErrorPayload = z.infer<typeof errorPayloadSchema>;
export type Debrief = z.infer<typeof debriefSchema>;
export type SettledReason = Extract<ServerEvent, { type: "bridge.settled" }>["payload"]["reasonCode"];

/* ------------------------------------------------------------------ */
/* 解析入口                                                            */
/* ------------------------------------------------------------------ */

export type ParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: "E_SCHEMA" | "E_UNSUPPORTED_TYPE" | "E_VERSION" | "E_TEXT_TOO_LONG"; message: string };

function toParseResult<T>(result: z.ZodSafeParseResult<T>): ParseResult<T> {
  if (result.success) return { ok: true, value: result.data };
  const first = result.error.issues[0];
  const message = first ? `${first.path.join(".") || "(root)"}: ${first.message}` : "未知 schema 错误";
  // 个别 issue 自带稳定错误码（如超长）；其余一律按格式错误处理
  const coded = (first as { params?: { code?: string } } | undefined)?.params?.code;
  if (coded === "E_TEXT_TOO_LONG") return { ok: false, code: "E_TEXT_TOO_LONG", message };
  return { ok: false, code: "E_SCHEMA", message };
}

export function parseClientMessage(raw: unknown): ParseResult<ClientAction> {
  if (typeof raw === "object" && raw !== null && "type" in raw) {
    const type = (raw as { type: unknown }).type;
    if (typeof type === "string" && !(ACTION_TYPES as readonly string[]).includes(type)) {
      return { ok: false, code: "E_UNSUPPORTED_TYPE", message: `未知消息类型：${type}` };
    }
    // 版本不兼容要单独报，否则会被 schema 的 literal 校验混成 `E_SCHEMA`
    const version = (raw as { v?: unknown }).v;
    if (version !== PROTOCOL_VERSION) {
      return { ok: false, code: "E_VERSION", message: `协议版本不兼容：需要 ${PROTOCOL_VERSION}` };
    }
  }
  return toParseResult(actionMessageSchema.safeParse(raw));
}

export function parseServerMessage(raw: unknown): ParseResult<ServerEvent> {
  return toParseResult(serverEventSchema.safeParse(raw));
}

/** 校验一份投影；服务端产出前、客户端收到后都应调用。 */
export function parseRoleView(raw: unknown): ParseResult<RoleView> {
  return toParseResult(roleViewSchema.safeParse(raw));
}
