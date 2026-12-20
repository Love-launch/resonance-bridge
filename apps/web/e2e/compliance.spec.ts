import { expect, test } from "@playwright/test";

/**
 * 文案与标识（W4-4）最小回归：入口与房间里的固定声明必须同时在场。
 * 逐项清单见 docs/compliance-checklist.md。
 */
test("入口与房间常驻 SIMULATED、AI 标识与免责声明", async ({ page }) => {
  await page.goto("/");

  // 入口：帮助说明里有免责声明与 AI 标识
  const help = page.getByTestId("help-panel");
  await expect(help).toBeVisible();
  await expect(help).toContainText("不是心理咨询");
  await expect(help).toContainText("AI 模拟，非真人");
  await expect(help).toContainText("不是危机干预渠道");

  // 场景卡片：SIMULATED 徽标与模拟推演说明
  await expect(page.getByTestId("scene-list")).toContainText("SIMULATED");
  await expect(page.locator(".card").filter({ hasText: "选择场景" })).toContainText("模拟推演");

  // 页脚：模拟推演声明 + AI 标签不可关闭的说明
  await expect(page.locator(".footer")).toContainText("不是心理咨询");
  await expect(page.locator(".footer")).toContainText("AI 模拟，非真人");

  // 进入房间后页脚换成本局声明，标识仍在
  await page.getByLabel("你的名字").fill("玩家A");
  await page.getByTestId("create-room").click();
  await expect(page.getByTestId("room-code")).toHaveText(/^[A-Z0-9]{6}$/);
  await expect(page.getByTestId("room-scene")).toContainText("SIMULATED");
  await expect(page.locator(".footer")).toContainText("AI 模拟，非真人");
  await expect(page.locator(".footer")).toContainText("不是心理咨询");
});
