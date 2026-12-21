import { expect, test } from "@playwright/test";

/**
 * 被顶号（W7-5）：同一凭证在另一个标签页 `session.resume` 后，服务端给旧连接发
 * `E_CONFLICT(reason=SESSION_EVICTED)` 并以 **4001** 关闭它。
 *
 * 旧标签页此时不该再诱导「重新连接」——再连只会把另一个标签页顶掉，来回拉锯。
 * 这里断言三件事：出现明确提示、顶栏状态变「已退出」、重连按钮消失；
 * 同时对照新标签页确实接管了座位（拿到投影），而不是两边都被拒。
 *
 * 凭证从旧标签页的入站帧里取（`room.created` 带 credential），用 dev 构建里的
 * `window.__rbSocket` 在第二个页面发出 resume——不需要真的复制标签页。
 */
test("座位被另一个标签页恢复后，旧标签页不再提供重连", async ({ browser }) => {
  const contextA = await browser.newContext();
  await contextA.addInitScript(recordInboundFrames);
  const tab1 = await contextA.newPage();

  const contextB = await browser.newContext();
  const tab2 = await contextB.newPage();

  try {
    await tab1.goto("/");
    await tab1.getByLabel("你的名字").fill("玩家A");
    await tab1.getByTestId("create-room").click();
    await expect(tab1.getByTestId("room-code")).toHaveText(/^[A-Z0-9]{6}$/);
    await expect(tab1.getByTestId("conn-status")).toHaveText("已连接");

    const credential = await credentialOf(tab1);
    expect(credential).toMatch(/^rb_sess_/);

    // 第二个标签页：用同一凭证恢复座位（模拟「在另一个标签页打开同一局」）
    await tab2.goto("/");
    await expect(tab2.getByTestId("conn-status")).toHaveText("已连接");
    await tab2.evaluate((value) => {
      const socket = (window as unknown as { __rbSocket?: WebSocket }).__rbSocket;
      socket?.send(
        JSON.stringify({
          v: "0.1",
          type: "session.resume",
          id: `01JBR1DGE${"0".repeat(17)}`,
          ts: Date.now(),
          payload: { credential: value, lastSeq: 0 },
        }),
      );
    }, credential);

    /* ---------- 旧标签页：明确提示 + 不再诱导重连 ---------- */

    await expect(tab1.getByTestId("evicted-notice")).toBeVisible({ timeout: 15_000 });
    await expect(tab1.getByTestId("evicted-notice")).toContainText("另一个标签页");
    await expect(tab1.getByTestId("conn-status")).toHaveText("已退出");
    // 重连入口直接消失，而不是留一个「点了会顶掉另一边」的按钮
    await expect(tab1.getByTestId("reconnect")).toHaveCount(0);

    /* ---------- 对照：新标签页拿到了座位 ---------- */

    await expect(tab2.getByTestId("evicted-notice")).toHaveCount(0);
    // resume 成功会下发 view.sync：房间界面出现，说明座位归了新连接
    await expect(tab2.getByTestId("phase")).toBeVisible({ timeout: 15_000 });
    await expect(tab2.getByTestId("phase")).toHaveText(/等待对方加入|双方已就绪/);
  } finally {
    await contextA.close();
    await contextB.close();
  }
});

/** 页内执行：把入站帧原文收集到 `window.__rbFrames`。只观测，不改动产品行为。 */
function recordInboundFrames(): void {
  const key = "__rbFrames";
  const frames: string[] = [];
  (window as unknown as Record<string, unknown>)[key] = frames;

  const Original = window.WebSocket;
  class RecordingSocket extends Original {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      this.addEventListener("message", (event: MessageEvent) => {
        if (typeof event.data === "string") frames.push(event.data);
      });
    }
  }
  window.WebSocket = RecordingSocket as unknown as typeof WebSocket;
}

/** 从入站帧里取会话凭证（`room.created` 的 payload）。 */
async function credentialOf(page: import("@playwright/test").Page): Promise<string> {
  const frames = await page.evaluate(
    () => (window as unknown as { __rbFrames?: string[] }).__rbFrames ?? [],
  );
  for (const frame of frames) {
    try {
      const parsed = JSON.parse(frame) as { type?: string; payload?: { credential?: string } };
      if (parsed.type === "room.created" && parsed.payload?.credential) return parsed.payload.credential;
    } catch {
      // 非 JSON 帧忽略
    }
  }
  throw new Error("入站帧里没有找到会话凭证");
}
