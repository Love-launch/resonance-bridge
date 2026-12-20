import { expect, test } from "@playwright/test";

/**
 * 断线重连（W5-2）：顶栏重连入口常驻，恢复后凭会话凭证找回原座位。
 *
 * 断线用 dev 构建里的 `window.__rbSocket` 主动关闭（生产构建不含这一分支）；
 * 重连时客户端先补发 `session.resume`，拿到原座位投影后才算恢复，
 * 所以断言「房间码不变 + 操作重新可用」，而不是只看状态灯变绿。
 */
test("断线后从顶栏重连，座位与房间都找得回来", async ({ page }) => {
  await page.goto("/");

  await page.getByTestId("create-room").click();
  await expect(page.getByTestId("room-code")).toHaveText(/^[A-Z0-9]{6}$/);
  const code = await page.getByTestId("room-code").textContent();
  await expect(page.getByTestId("conn-status")).toHaveText("已连接");

  await page.evaluate(() => {
    (window as unknown as { __rbSocket?: WebSocket }).__rbSocket?.close();
  });
  await expect(page.getByTestId("conn-status")).toHaveText("已断开", { timeout: 20_000 });

  await page.getByTestId("reconnect").click();

  await expect(page.getByTestId("conn-status")).toHaveText("已连接", { timeout: 20_000 });
  // 房间码没变：resume 认回了同一个座位，而不是新建一间房
  await expect(page.getByTestId("room-code")).toHaveText(code ?? "");
  // 投影随 resume 重发，房间内的动作重新可用
  await expect(page.getByTestId("ready")).toBeEnabled();
  // 关键证据：点下去服务端真的认这手动作（没 resume 会回 E_UNAUTHENTICATED，按钮不会变）
  await page.getByTestId("ready").click();
  await expect(page.getByTestId("ready")).toHaveAttribute("aria-pressed", "true");
});
