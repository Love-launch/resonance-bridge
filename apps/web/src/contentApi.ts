/**
 * 场景目录：读服务端的 `GET /content`。
 *
 * 目录只含**公开**元数据（标题、主题、难度、一句话简介），线索与房间状态都不在这里，
 * 所以它可以跨源读、也可以缓存；真正入座后的一切仍只走 WebSocket 投影。
 */

import { useCallback, useEffect, useState } from "react";
import { contentListSchema, type ContentSummary } from "@rb/protocol";

const env = (import.meta as { env?: Record<string, string> }).env ?? {};

/**
 * 目录地址：默认同源 `/content`（本地与隧道都由代理转发到权威服务端）。
 * 设置了 `VITE_WS_URL` 时按它的源拼出 HTTP 地址（`wss://` → `https://`），
 * 这样静态托管的前端也能找对后端，不用再维护第二份配置。
 */
export function contentListUrl(): string {
  const configured = env.VITE_WS_URL;
  if (!configured) return "/content";
  try {
    const base = new URL(configured);
    base.protocol = base.protocol === "wss:" ? "https:" : "http:";
    return new URL("/content", base.origin).toString();
  } catch {
    return "/content";
  }
}

export type ContentListResult =
  | { ok: true; items: ContentSummary[] }
  | { ok: false; message: string };

export async function fetchContentList(signal?: AbortSignal): Promise<ContentListResult> {
  try {
    const response = await fetch(contentListUrl(), { signal });
    if (!response.ok) return { ok: false, message: `场景列表加载失败（HTTP ${response.status}）` };
    const parsed = contentListSchema.safeParse(await response.json());
    if (!parsed.success) return { ok: false, message: "场景列表不符合协议，已拒绝渲染" };
    return { ok: true, items: parsed.data.items };
  } catch (error) {
    if ((error as Error).name === "AbortError") return { ok: false, message: "场景列表请求已取消" };
    return { ok: false, message: "连不上服务端，无法获取场景列表" };
  }
}

export interface ContentListState {
  status: "loading" | "ready" | "error";
  items: ContentSummary[];
  message: string | null;
  reload: () => void;
}

export function useContentList(): ContentListState {
  const [items, setItems] = useState<ContentSummary[]>([]);
  const [status, setStatus] = useState<ContentListState["status"]>("loading");
  const [message, setMessage] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    setStatus("loading");
    setMessage(null);

    void fetchContentList(controller.signal).then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setItems(result.items);
        setStatus("ready");
        return;
      }
      setStatus("error");
      setMessage(result.message);
    });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [attempt]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  return { status, items, message, reload };
}
