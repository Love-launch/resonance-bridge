/** WebSocket 连接与动作发送；界面只读投影，不参与判定。 */

import { useCallback, useEffect, useRef, useState } from "react";
import { PROTOCOL_VERSION } from "@rb/protocol";
import { applyServerEvent, initialState, markEvicted, type RoomState } from "./roomState.js";
import { actionId, ulid } from "./ulid.js";

/**
 * 默认走**同源**的 `/ws`：
 * - 本地 `pnpm dev:web` 时由 Vite 代理到 `ws://localhost:8787`（见 vite.config.ts）；
 * - 经临时隧道暴露时自动变成 `wss://<隧道域名>/ws`，不用改代码；
 * - 静态托管（没有代理）或要连别的后端时，用 `VITE_WS_URL` 显式覆盖。
 */
const DEFAULT_URL = sameOriginWsUrl("ws://localhost:8787/ws");

function sameOriginWsUrl(fallback: string): string {
  if (typeof window === "undefined" || !window.location) return fallback;
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws`;
}

export function serverUrl(): string {
  const configured = (import.meta as { env?: Record<string, string> }).env?.VITE_WS_URL;
  return configured && configured.length > 0 ? configured : DEFAULT_URL;
}

export interface SegmentChoice {
  index: number;
  choice: string;
}

export interface UseRoom {
  state: RoomState;
  connect: () => void;
  createRoom: (contentId: string, displayName: string, freeText?: boolean, withAi?: boolean) => void;
  joinRoom: (code: string, displayName: string) => void;
  setReady: (ready: boolean) => void;
  startRoom: () => void;
  speakCard: (cardId: string) => void;
  speakText: (text: string) => void;
  assignSegment: (segment: number, choice: string) => void;
  submitBridge: (segments: SegmentChoice[]) => void;
  ackDebrief: () => void;
  leaveRoom: () => void;
}

export function useRoom(url: string = serverUrl()): UseRoom {
  const [state, setState] = useState<RoomState>(initialState);
  const socketRef = useRef<WebSocket | null>(null);
  // 连接尚在建立时先入队：点得快也不该把动作静默丢掉
  const outboxRef = useRef<string[]>([]);
  // 动作回调要读最新 roomId，但不应因每次投影更新而重建
  const roomIdRef = useRef<string | null>(null);
  // 重连要用凭证与已见序号「找回座位」，同样走 ref，避免闭包读到旧值
  const credentialRef = useRef<string | null>(null);
  const lastSeqRef = useRef(0);
  const leftRef = useRef(false);

  useEffect(() => {
    roomIdRef.current = state.roomId;
    credentialRef.current = state.credential;
    lastSeqRef.current = state.lastSeq;
  }, [state.roomId, state.credential, state.lastSeq]);

  const connect = useCallback(() => {
    socketRef.current?.close();
    setState((previous) => ({ ...previous, status: "connecting" }));

    const socket = new WebSocket(url);
    socketRef.current = socket;
    // e2e 需要一个可控的「断线」；只在 dev server 里挂，生产构建不含此分支
    if (import.meta.env.DEV) {
      (window as unknown as { __rbSocket?: WebSocket }).__rbSocket = socket;
    }

    socket.addEventListener("open", () => {
      if (socketRef.current !== socket) return;
      setState((previous) => ({ ...previous, status: "open" }));
      // 先凭会话凭证找回座位，再补发断线期间攒下的动作（否则那些动作会被判未认证）
      const credential = credentialRef.current;
      if (credential && !leftRef.current) {
        socket.send(
          JSON.stringify({
            v: PROTOCOL_VERSION,
            type: "session.resume",
            id: ulid(),
            ts: Date.now(),
            payload: { credential, lastSeq: lastSeqRef.current },
          }),
        );
      }
      // 把建立连接期间攒下的动作按顺序发出去
      const pending = outboxRef.current;
      outboxRef.current = [];
      for (const data of pending) socket.send(data);
    });
    socket.addEventListener("message", (event) => {
      if (socketRef.current !== socket) return;
      try {
        const parsed: unknown = JSON.parse(String(event.data));
        setState((previous) => applyServerEvent(previous, parsed));
      } catch {
        setState((previous) => ({ ...previous, errors: ["收到无法解析的消息"].slice(-5) }));
      }
    });
    socket.addEventListener("close", (event) => {
      // 旧连接被主动替换时，不要把新连接的状态和队列带坏
      if (socketRef.current !== socket) return;
      // 断线时丢弃未发出的动作：重连后不该替玩家「补点」一次建房
      outboxRef.current = [];
      // 4001 = 座位被同角色的新连接接管（服务端 core.resume）：这条连接已经作废，
      // 重连只会再把另一边顶掉，所以直接进「被顶号」终态，不等于普通断线
      setState((previous) =>
        event.code === 4001 ? markEvicted(previous) : { ...previous, status: "closed" },
      );
    });
  }, [url]);

  useEffect(() => {
    connect();
    return () => socketRef.current?.close();
  }, [connect]);

  const send = useCallback((message: Record<string, unknown>) => {
    const socket = socketRef.current;
    const data = JSON.stringify(message);
    if (!socket || socket.readyState === WebSocket.CONNECTING) {
      // 只缓冲连接建立期间的点击（上限 20 条，避免断线时无限堆积）
      if (outboxRef.current.length < 20) outboxRef.current.push(data);
      return;
    }
    if (socket.readyState !== WebSocket.OPEN) return;
    socket.send(data);
  }, []);

  const dispatch = useCallback(
    (type: string, payload: Record<string, unknown>, prefix: string) => {
      const roomId = roomIdRef.current;
      send({
        v: PROTOCOL_VERSION,
        type,
        id: ulid(),
        ts: Date.now(),
        ...(roomId ? { roomId } : {}),
        payload: { actionId: actionId(prefix), ...payload },
      });
    },
    [send],
  );

  const createRoom = useCallback(
    (contentId: string, displayName: string, freeText = false, withAi = false) => {
      leftRef.current = false;
      send({
        v: PROTOCOL_VERSION,
        type: "room.create",
        id: ulid(),
        ts: Date.now(),
        payload: { actionId: actionId("create"), contentId, displayName, freeText, withAi },
      });
    },
    [send],
  );

  const joinRoom = useCallback(
    (code: string, displayName: string) => {
      leftRef.current = false;
      // 加入方不会收到 room.created；房间码就是自己输入的这串，本地先记住
      setState((previous) => ({ ...previous, code: code.toUpperCase() }));
      send({
        v: PROTOCOL_VERSION,
        type: "room.join",
        id: ulid(),
        ts: Date.now(),
        payload: { actionId: actionId("join"), code: code.toUpperCase(), displayName },
      });
    },
    [send],
  );

  const setReady = useCallback((ready: boolean) => dispatch("room.ready", { ready }, "ready"), [dispatch]);
  const startRoom = useCallback(() => dispatch("room.start", {}, "start"), [dispatch]);
  const speakCard = useCallback(
    (cardId: string) => dispatch("comm.speak", { mode: "card", cardId }, "speak"),
    [dispatch],
  );
  const speakText = useCallback(
    (text: string) => dispatch("comm.speak", { mode: "text", text }, "speak"),
    [dispatch],
  );
  const assignSegment = useCallback(
    (segment: number, choice: string) => dispatch("bridge.assign", { segment, choice }, "assign"),
    [dispatch],
  );
  const submitBridge = useCallback(
    (segments: SegmentChoice[]) => dispatch("bridge.submit", { segments }, "submit"),
    [dispatch],
  );
  const ackDebrief = useCallback(() => dispatch("debrief.ack", {}, "ack"), [dispatch]);
  const leaveRoom = useCallback(() => {
    dispatch("room.leave", {}, "leave");
    // 主动离开后不再凭旧凭证找回座位，并回到入口页
    leftRef.current = true;
    credentialRef.current = null;
    roomIdRef.current = null;
    setState((previous) => ({ ...initialState, status: previous.status }));
  }, [dispatch]);

  return {
    state,
    connect,
    createRoom,
    joinRoom,
    setReady,
    startRoom,
    speakCard,
    speakText,
    assignSegment,
    submitBridge,
    ackDebrief,
    leaveRoom,
  };
}
