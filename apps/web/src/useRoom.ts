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

export interface UseRoom {
  state: RoomState;
  connect: () => void;
  createRoom: (contentId: string, displayName: string) => void;
  joinRoom: (code: string, displayName: string) => void;
}

export function useRoom(url: string = serverUrl()): UseRoom {
  const [state, setState] = useState<RoomState>(initialState);
  const socketRef = useRef<WebSocket | null>(null);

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

  const envelope = useCallback(
    (type: string, payload: Record<string, unknown>, roomId?: string) => ({
      v: PROTOCOL_VERSION,
      type,
      id: ulid(),
      ts: Date.now(),
      ...(roomId ? { roomId } : {}),
      payload,
    }),
    [],
  );

  const createRoom = useCallback(
    (contentId: string, displayName: string) => {
      send(envelope("room.create", { actionId: actionId("create"), contentId, displayName }));
    },
    [envelope, send],
  );

  const joinRoom = useCallback(
    (code: string, displayName: string) => {
      send(envelope("room.join", { actionId: actionId("join"), code: code.toUpperCase(), displayName }));
    },
    [envelope, send],
  );

  return { state, connect, createRoom, joinRoom };
}
