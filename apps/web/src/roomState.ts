/**
 * 客户端状态归约：**只消费服务端投影**，不在本地推算局面。
 *
 * 同时校验 `viewHash`：哈希对不上说明投影被中间层改过，界面要明确告警，
 * 而不是继续按错误数据渲染。
 */

import { computeViewHash, omitKey, parseServerMessage, type RoleView, type ServerEvent } from "@rb/protocol";

export interface RoomState {
  status: "idle" | "connecting" | "open" | "closed";
  code: string | null;
  credential: string | null;
  view: RoleView | null;
  hashOk: boolean;
  errors: string[];
  lastEvent: string | null;
}

export const initialState: RoomState = {
  status: "idle",
  code: null,
  credential: null,
  view: null,
  hashOk: true,
  errors: [],
  lastEvent: null,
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
  switch (message.type) {
    case "room.created": {
      const payload = message.payload;
      return { ...state, code: payload.code, credential: payload.credential, lastEvent: message.type };
    }
    case "room.joined": {
      return { ...state, credential: message.payload.credential, lastEvent: message.type };
    }
    case "view.sync":
    case "view.patch": {
      const view = message.payload.view;
      return { ...state, view, hashOk: verifyViewHash(view), lastEvent: message.type };
    }
    case "error": {
      return { ...state, errors: [...state.errors, message.payload.message].slice(-5), lastEvent: message.type };
    }
    default:
      return { ...state, lastEvent: message.type };
  }
}
