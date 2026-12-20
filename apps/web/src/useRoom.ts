/** WebSocket 连接与动作发送；界面只读投影，不参与判定。 */

import { useCallback, useEffect, useRef, useState } from "react";
import { PROTOCOL_VERSION } from "@rb/protocol";
import { applyServerEvent, initialState, type RoomState } from "./roomState.js";
import { actionId, ulid } from "./ulid.js";

const DEFAULT_URL = "ws://localhost:8787/ws";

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
  createRoom: (contentId: string, displayName: string) => void;
  joinRoom: (code: string, displayName: string) => void;
  setReady: (ready: boolean) => void;
  startRoom: () => void;
  speakCard: (cardId: string) => void;
  assignSegment: (segment: number, choice: string) => void;
  submitBridge: (segments: SegmentChoice[]) => void;
  ackDebrief: () => void;
  leaveRoom: () => void;
}

export function useRoom(url: string = serverUrl()): UseRoom {
  const [state, setState] = useState<RoomState>(initialState);
  const socketRef = useRef<WebSocket | null>(null);
  // 动作回调要读最新 roomId，但不应因每次投影更新而重建
  const roomIdRef = useRef<string | null>(null);

  useEffect(() => {
    roomIdRef.current = state.roomId;
  }, [state.roomId]);

  const connect = useCallback(() => {
    socketRef.current?.close();
    setState((previous) => ({ ...previous, status: "connecting" }));

    const socket = new WebSocket(url);
    socketRef.current = socket;

    socket.addEventListener("open", () => {
      setState((previous) => ({ ...previous, status: "open" }));
    });
    socket.addEventListener("message", (event) => {
      try {
        const parsed: unknown = JSON.parse(String(event.data));
        setState((previous) => applyServerEvent(previous, parsed));
      } catch {
        setState((previous) => ({ ...previous, errors: ["收到无法解析的消息"].slice(-5) }));
      }
    });
    socket.addEventListener("close", () => {
      setState((previous) => ({ ...previous, status: "closed" }));
    });
  }, [url]);

  useEffect(() => {
    connect();
    return () => socketRef.current?.close();
  }, [connect]);

  const send = useCallback((message: Record<string, unknown>) => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify(message));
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
    (contentId: string, displayName: string) => {
      send({
        v: PROTOCOL_VERSION,
        type: "room.create",
        id: ulid(),
        ts: Date.now(),
        payload: { actionId: actionId("create"), contentId, displayName },
      });
    },
    [send],
  );

  const joinRoom = useCallback(
    (code: string, displayName: string) => {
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
  const assignSegment = useCallback(
    (segment: number, choice: string) => dispatch("bridge.assign", { segment, choice }, "assign"),
    [dispatch],
  );
  const submitBridge = useCallback(
    (segments: SegmentChoice[]) => dispatch("bridge.submit", { segments }, "submit"),
    [dispatch],
  );
  const ackDebrief = useCallback(() => dispatch("debrief.ack", {}, "ack"), [dispatch]);
  const leaveRoom = useCallback(() => dispatch("room.leave", {}, "leave"), [dispatch]);

  return {
    state,
    connect,
    createRoom,
    joinRoom,
    setReady,
    startRoom,
    speakCard,
    assignSegment,
    submitBridge,
    ackDebrief,
    leaveRoom,
  };
}
