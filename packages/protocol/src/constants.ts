/**
 * 协议常量：版本、固定标签、稳定错误码。
 *
 * 错误码是契约：只能追加，不复用旧码含义（见 docs/protocol.md §4）。
 */

export const PROTOCOL_VERSION = "0.1" as const;

/** AI 陪练标识。固定用全角逗号，CI 会拦括号版与半角版。 */
export const LABEL_AI_SIMULATED = "AI 模拟，非真人" as const;

export const ERROR_CODES = [
  "E_SCHEMA",
  "E_UNSUPPORTED_TYPE",
  "E_VERSION",
  "E_UNAUTHENTICATED",
  "E_FORBIDDEN",
  "E_NOT_FOUND",
  "E_ROOM_FULL",
  "E_PHASE",
  "E_CONFLICT",
  "E_TEXT_TOO_LONG",
  "E_TEXT_DISABLED",
  "E_TEXT_REJECTED",
  "E_TOO_LARGE",
  "E_CONTENT_UNAVAILABLE",
  "E_AI_UNAVAILABLE",
  "E_RATE_LIMITED",
  "E_TIMEOUT",
  "E_INTERNAL",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** 面向玩家的简短说明；技术细节只写日志，不回显给对手。 */
export const ERROR_MESSAGES: Record<ErrorCode, string> = {
  E_SCHEMA: "消息格式不符合协议",
  E_UNSUPPORTED_TYPE: "不支持的消息类型，请刷新客户端",
  E_VERSION: "协议版本不兼容，请刷新客户端",
  E_UNAUTHENTICATED: "缺少或无效的会话凭证",
  E_FORBIDDEN: "该操作不属于你的座位",
  E_NOT_FOUND: "房间不存在或已关闭",
  E_ROOM_FULL: "房间已满",
  E_PHASE: "当前阶段不允许该操作",
  E_CONFLICT: "同一操作标识不能用于不同内容，请刷新后重试",
  E_TEXT_TOO_LONG: "发言超出字数限制",
  E_TEXT_DISABLED: "这个房间没有开启自由文本，请用语句卡发言",
  // 审核拦截一律中性表述：不指责玩家、不解释命中了哪条规则、不公开规则细节
  E_TEXT_REJECTED: "这条内容没有通过发送前检查，换一种说法再试",
  E_TOO_LARGE: "消息体积超出上限",
  E_CONTENT_UNAVAILABLE: "指定内容不存在或未通过校验",
  E_AI_UNAVAILABLE: "陪练引擎当前不可用，请改用真人房间",
  E_RATE_LIMITED: "发言过于频繁，请稍后再试",
  E_TIMEOUT: "回合或房间已超时",
  E_INTERNAL: "服务端内部错误",
};

/**
 * `E_CONFLICT` 的细分原因。同一个错误码在界面上的处置完全不同：
 *
 * - `ACTION_ID_REUSED`：幂等缓存命中但载荷变了，换个 `actionId` 重发即可；
 * - `RESUME_AHEAD`：本机记下的序号比服务端新，只能重新加入房间；
 * - `SESSION_EVICTED`：座位已在别处恢复，这条连接退出，不该再重连。
 *
 * 由服务端显式下发，客户端不按文案猜。
 */
export const CONFLICT_REASONS = ["ACTION_ID_REUSED", "RESUME_AHEAD", "SESSION_EVICTED"] as const;

export type ConflictReason = (typeof CONFLICT_REASONS)[number];

export const ACTION_TYPES = [
  "room.create",
  "room.join",
  "room.leave",
  "room.ready",
  "room.start",
  "session.resume",
  "comm.speak",
  "bridge.assign",
  "bridge.submit",
  "debrief.ack",
] as const;

export type ActionType = (typeof ACTION_TYPES)[number];

export const EVENT_TYPES = [
  "room.created",
  "room.joined",
  "room.seatChanged",
  "room.started",
  "comm.spoken",
  "bridge.assigned",
  "bridge.settled",
  "debrief.ready",
  "view.sync",
  "view.patch",
  "error",
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

/** 一条自由文本的上限（按 Unicode 码点计，见 docs/protocol.md §2）。 */
export const MAX_FREE_TEXT_CODE_POINTS = 48;

/**
 * 单帧消息体积上限（字节）。最长的一帧是 `bridge.submit`，远小于此值；
 * 超过即拒绝并断开，避免用超长帧占内存。
 */
export const MAX_MESSAGE_BYTES = 8 * 1024;

/** 桥梁段落数，与内容 schema 的 segmentCount 常量保持一致。 */
export const SEGMENT_COUNT = 6;

/** 每局回合上限的默认值；可由内容或服务端覆盖。 */
export const DEFAULT_TURNS = 12;
