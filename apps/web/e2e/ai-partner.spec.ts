import { expect, test } from "@playwright/test";

/**
 * AI 陪练入口（W4-3）：
 *
 * 单人也能直接开局；「AI 模拟，非真人」在**顶栏、消息流、结算**三处常驻，
 * 且界面上没有关闭入口。
 */
test("和 AI 陪练直接开局，AI 标识在顶栏、消息流与结算常驻", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("你的名字").fill("玩家A");
  await page.getByTestId("create-ai-room").click();
  await expect(page.getByTestId("room-code")).toHaveText(/^[A-Z0-9]{6}$/);

  // 顶栏：AI 标识从入座起就常驻
  await expect(page.getByTestId("ai-header-badge")).toHaveText("AI 模拟，非真人");
  await expect(page.getByTestId("peer-status")).toContainText("AI 模拟，非真人");
  await expect(page.getByTestId("peer-status")).toContainText("已就绪");

  await page.getByTestId("ready").click();
  await page.getByTestId("start").click();
  await expect(page.getByTestId("phase")).toHaveText("进行中");

  // 消息流：陪练自己开口，每条都带 AI 标签
  await expect(page.getByTestId("spoken-0")).toContainText("对方 · AI");
  await expect(page.getByTestId("ai-transcript-badge")).toContainText("AI 模拟，非真人");
  await expect(page.getByTestId("ai-header-badge")).toBeVisible();

  // 玩家出一手，陪练回应一手（每次最多一条，不刷屏）
  await page.getByTestId("card-card-ask-open").click();
  await expect(page.locator(".transcript li")).toHaveCount(3);

  // 六段按默认选项指定并提交 → 结算
  for (const index of [1, 2, 3, 4, 5, 6]) {
    await page.getByTestId(`assign-submit-${index}`).click();
  }
  await page.getByTestId("submit-bridge").click();
  await expect(page.getByTestId("phase")).toHaveText("已结算");

  // 结算：AI 标识仍在，且不评价人
  await expect(page.getByTestId("ai-settle-badge")).toContainText("AI 模拟，非真人");
  await expect(page.getByTestId("ai-header-badge")).toBeVisible();
  await expect(page.getByTestId("debrief-prompt")).toBeVisible();
});
