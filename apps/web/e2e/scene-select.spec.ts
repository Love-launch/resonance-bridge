import { expect, test } from "@playwright/test";

/**
 * 场景选择界面（W4-1）：
 * 五个场景都要列出主题、难度与一句话简介，且按所选 `contentId` 建房，
 * 而不是写死 bridge-01。
 */
test("场景选择列出五个场景，并按所选场景建房", async ({ page }) => {
  await page.goto("/");

  const list = page.getByTestId("scene-list");
  await expect(list).toBeVisible();
  await expect(list.locator("li")).toHaveCount(5);

  for (const title of ["涨水的河", "夜里的渡口", "老城的石阶", "山谷的风", "节日的桥"]) {
    await expect(list).toContainText(title);
  }
  // 主题、难度、一句话简介与 SIMULATED 标注都在界面上
  await expect(list).toContainText("应急搭建");
  await expect(list).toContainText("挑战");
  await expect(list).toContainText("两人各持一半材料条件");
  await expect(list.locator(".badge").first()).toHaveText("SIMULATED");

  // 默认选中第一个场景
  await expect(page.getByTestId("selected-scene")).toContainText("涨水的河");

  // 换成非 bridge-01 的场景
  await page.getByTestId("scene-bridge-03").click();
  await expect(page.getByTestId("scene-bridge-03")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("scene-bridge-01")).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("selected-scene")).toContainText("老城的石阶");

  await page.getByLabel("你的名字").fill("玩家A");
  const create = page.getByTestId("create-room");
  await expect(create).toContainText("老城的石阶");
  await create.click();

  // 房间里显示的就是所选场景，而不是默认的 bridge-01
  await expect(page.getByTestId("room-scene")).toContainText("老城的石阶");
  await expect(page.getByTestId("room-scene")).toContainText("bridge-03");
  await expect(page.getByTestId("room-code")).toHaveText(/^[A-Z0-9]{6}$/);
});
