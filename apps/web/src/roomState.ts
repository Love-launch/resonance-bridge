/**
 * 客户端状态归约：**只消费服务端投影**，不在本地推算局面。
 *
 * 同时校验 `viewHash`：哈希对不上说明投影被中间层改过，界面要明确告警，
 * 而不是继续按错误数据渲染。
 */

import {
  computeViewHash,
  omitKey,
  parseServerMessage,
  type Debrief,
  type ErrorPayload,
  type RoleView,
  type ServerEvent,
} from "@rb/protocol";

export interface SpokenEntry {
  from: "self" | "peer";
  mode: "card" | "text";
  cardId?: string;
  text?: string;
  turn: number;
}

/**
 * 结算结果；只从服务端 `bridge.settled` 事件抄下来供界面做视觉反馈。
 * 界面不据此重新判定，也不反推具体哪一段错。
 */
export type Settlement = Extract<ServerEvent, { type: "bridge.settled" }>["payload"];

export interface RoomState {
  status: "idle" | "connecting" | "open" | "closed";
  code: string | null;
  roomId: string | null;
  credential: string | null;
  view: RoleView | null;
  hashOk: boolean;
  errors: string[];
  lastEvent: string | null;
  /** 已发生的发言（按服务端事件顺序）；只用于展示，不参与判定。 */
  spoken: SpokenEntry[];
  /** 结算后的复盘文案；未结算为 null。 */
  debrief: Debrief | null;
  /** 服务端结算事件；只用于桥梁视觉状态，未结算为 null。 */
  settled: Settlement | null;
  /** 双方就绪状态；来自 `room.seatChanged`，用于「就绪/取消就绪」的按钮文案。 */
  seats: { a: boolean; b: boolean } | null;
  /** 收到过的最大事件序号；断线重连时作为 `session.resume.lastSeq` 上报。 */
  lastSeq: number;
  /**
   * 座位已被同角色的另一条连接接管（服务端以 4001 关闭本连接）。
   * 置位后界面不再提供「重新连接」——重连只会把另一边顶掉，属于无谓操作。
   */
  evicted: boolean;
}

export const initialState: RoomState = {
  status: "idle",
  code: null,
  roomId: null,
  credential: null,
  view: null,
  hashOk: true,
  errors: [],
  lastEvent: null,
  spoken: [],
  debrief: null,
  settled: null,
  seats: null,
  lastSeq: 0,
  evicted: false,
};

export function verifyViewHash(view: RoleView): boolean {
  return computeViewHash(omitKey(view as unknown as Record<string, unknown>, "viewHash")) === view.viewHash;
}

/**
 * 连接已被服务端以 4001 关闭（座位在别处恢复）。
 *
 * 这是**终态**：重连会再次把另一边顶掉，所以界面要把「重新连接」收起来，
 * 只提示回另一个标签页继续。
 */
export function markEvicted(state: RoomState): RoomState {
  return { ...state, status: "closed", evicted: true };
}

/**
 * 错误文案：`E_CONFLICT` 一个错误码对应三种完全不同的处置，
 * 直接照抄 `payload.message` 会让玩家不知道该重连还是该重新加入。
 * 服务端已经用 `payload.reason` 标了原因，这里按原因给出各自的动作提示。
 */
export function describeError(payload: ErrorPayload): string {
  switch (payload.reason) {
    case "SESSION_EVICTED":
      // 被顶号：这一页已经失效，重连只会把另一边再顶掉，必须明确说「别在这页继续」
      return "这个座位已在另一个标签页恢复，本页已退出（房间码不变）；请回到打开着的那个标签页继续。";
    case "RESUME_AHEAD":
      // 本机序号领先服务端：原地续接没有意义，只能重新加入
      return "本机记录的进度比服务端新，无法原地续接；请用房间码重新加入房间。";
    case "ACTION_ID_REUSED":
      return "同一条操作被复用于不同内容，请刷新后重试。";
    default:
      return payload.message;
  }
}

export function applyServerEvent(state: RoomState, raw: unknown): RoomState {
  const parsed = parseServerMessage(raw);
  if (!parsed.ok) {
    return { ...state, errors: [...state.errors, `收到不符合协议的消息：${parsed.message}`].slice(-5) };
  }

  const message: ServerEvent = parsed.value;
  // 信封里的 roomId 是可信来源：加入方没有 room.created，但每个投影都带 roomId
  const roomId = message.roomId ?? state.roomId;
  // 记下已见的最大序号，重连时原样上报，服务端据此判断要不要补发
  const base: RoomState = {
    ...state,
    lastSeq: typeof message.seq === "number" ? Math.max(state.lastSeq, message.seq) : state.lastSeq,
  };

  switch (message.type) {
    case "room.created": {
      // 房间标识在 payload 里（创建方没有信封 roomId）
      const payload = message.payload;
      return { ...base, code: payload.code, roomId: payload.roomId, credential: payload.credential, lastEvent: message.type };
    }
    case "room.joined": {
      return { ...base, roomId, credential: message.payload.credential, lastEvent: message.type };
    }
    case "room.seatChanged": {
      const seats = { a: false, b: false };
      for (const seat of message.payload.seats) seats[seat.role] = seat.ready;
      return { ...base, roomId, seats, lastEvent: message.type };
    }
    case "comm.spoken": {
      const { from, mode, cardId, text, turn } = message.payload;
      return {
        ...state,
        roomId,
        spoken: [...state.spoken, { from, mode, ...(cardId ? { cardId } : {}), ...(text ? { text } : {}), turn }],
        lastEvent: message.type,
      };
    }
    case "debrief.ready": {
      return { ...base, roomId, debrief: message.payload.debrief, lastEvent: message.type };
    }
    case "bridge.settled": {
      // 只记录服务端给的 outcome / reasonCode；界面不自行判断哪一段错
      return { ...base, roomId, settled: message.payload, lastEvent: message.type };
    }
    case "view.sync":
    case "view.patch": {
      const view = message.payload.view;
      if (!verifyViewHash(view)) {
        // 校验失败：**保留上一份可信投影**并转只读，绝不把被改过的内容渲染出去
        return { ...base, roomId, hashOk: false, lastEvent: message.type };
      }
      return { ...base, roomId, view, hashOk: true, lastEvent: message.type };
    }
    case "error": {
      return {
        ...state,
        roomId,
        errors: [...state.errors, describeError(message.payload)].slice(-5),
        // 错误先于 4001 关闭到达：先置位，界面不用等 close 事件才给出提示
        ...(message.payload.reason === "SESSION_EVICTED" ? { evicted: true } : {}),
        lastEvent: message.type,
      };
    }
    default:
      return { ...base, roomId, lastEvent: message.type };
  }
}
