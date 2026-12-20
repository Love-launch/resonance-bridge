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
  /** 双方就绪状态；来自 `room.seatChanged`，用于「就绪/取消就绪」的按钮文案。 */
  seats: { a: boolean; b: boolean } | null;
  /** 收到过的最大事件序号；断线重连时作为 `session.resume.lastSeq` 上报。 */
  lastSeq: number;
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
  seats: null,
  lastSeq: 0,
};

export function verifyViewHash(view: RoleView): boolean {
  return computeViewHash(omitKey(view as unknown as Record<string, unknown>, "viewHash")) === view.viewHash;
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
        errors: [...state.errors, message.payload.message].slice(-5),
        lastEvent: message.type,
      };
    }
    default:
      return { ...base, roomId, lastEvent: message.type };
  }
}
