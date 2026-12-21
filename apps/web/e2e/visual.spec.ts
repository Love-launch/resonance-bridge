import { expect, test } from "@playwright/test";

/**
 * 桥梁视觉语言（呈现层）：
 *
 * - 桥板随公开进度「铺设」而生长，结算成功才出现合龙光带与对勾；
 * - 错位结算只表达「接缝没有对齐」，不暴露具体哪一段错；
 * - 减少动效时动画全部关闭，但静态形状与文案仍然表达同一状态；
 * - 移动端 390×844 不出现横向滚动，触控目标不小于 44px。
 */
async function startAiRoom(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.getByLabel("你的名字").fill("玩家A");
  await page.getByTestId("create-ai-room").click();
  await expect(page.getByTestId("room-code")).toHaveText(/^[A-Z0-9]{6}$/);
  await page.getByTestId("ready").click();
  await page.getByTestId("start").click();
  await expect(page.getByTestId("phase")).toHaveText("进行中");
}

async function placeAllSegments(page: import("@playwright/test").Page) {
  for (const index of [1, 2, 3, 4, 5, 6]) {
    await page.getByTestId(`assign-submit-${index}`).click();
  }
}

test("桥板随指定生长，成功结算后出现合龙光带与对勾", async ({ page }) => {
  await startAiRoom(page);
  const scene = page.getByTestId("bridge-scene");

  await expect(scene).toHaveAttribute("data-state", "building");
  await expect(scene.locator(".plank.pending")).toHaveCount(6);
  await expect(page.getByTestId("bridge-state")).toContainText("施工中");

  await placeAllSegments(page);
  await expect(scene.locator(".plank.placed")).toHaveCount(6);
  await expect(page.getByTestId("bridge-state")).toContainText("已铺设 6/6");

  await page.getByTestId("submit-bridge").click();
  await expect(scene).toHaveAttribute("data-state", "built");
  await expect(page.getByTestId("bridge-state")).toContainText("合龙");
  await expect(scene.locator(".bridge-check")).toHaveCSS("opacity", "1");
  await expect(scene.locator(".bridge-glow")).toHaveCSS("opacity", "0.9");
  await expect(page.locator(".segments li.confirmed")).toHaveCount(6);

  // AI 陪练标识在视觉升级后仍然常驻
  await expect(page.getByTestId("ai-header-badge")).toHaveText("AI 模拟，非真人");
  await expect(scene.locator(".scene-ai")).toHaveCount(1);
});

test("错位结算表达为桥面接缝不齐，不点名具体段落", async ({ page }) => {
  await startAiRoom(page);
  const scene = page.getByTestId("bridge-scene");

  // 第一段选错，其余用默认正确选项
  await page.getByTestId("submit-1").selectOption("sand");
  await page.getByTestId("submit-bridge").click();

  await expect(scene).toHaveAttribute("data-state", "mismatch");
  await expect(page.getByTestId("bridge-state")).toContainText("接缝没有对齐");
  // 接缝在 0.55~1 之间呼吸，不能断言精确值；只要稳定可见即可
  await expect
    .poll(async () =>
      Number(await scene.locator(".plank-seam").first().evaluate((node) => getComputedStyle(node).opacity)),
    )
    .toBeGreaterThan(0.5);
  await expect(scene.locator(".scene-align line").first()).toHaveCSS("opacity", "0.9");
  // 不泄漏具体哪一段错：视觉文案里不出现段号
  await expect(page.getByTestId("bridge-state")).not.toContainText(/第\s*\d\s*段/);
});

test("减少动效：动画关闭后，静态形状与文案仍完整", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await startAiRoom(page);

  await expect(page.locator(".wave-a")).toHaveCSS("animation-name", "none");
  await expect(page.locator(".plank-bob").first()).toHaveCSS("animation-name", "none");

  await placeAllSegments(page);
  await page.getByTestId("submit-bridge").click();
  const scene = page.getByTestId("bridge-scene");
  await expect(scene).toHaveAttribute("data-state", "built");
  await expect(scene.locator(".bridge-check")).toHaveCSS("opacity", "1");
  await expect(page.getByTestId("bridge-state")).toContainText("合龙");
});

test.describe("移动端 390×844", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("无横向滚动，桥面与触控目标可操作", async ({ page }) => {
    await startAiRoom(page);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);

    const scene = page.getByTestId("bridge-scene");
    const sceneBox = await scene.boundingBox();
    expect(sceneBox?.width ?? 0).toBeLessThanOrEqual(390);

    const ready = await page.getByTestId("ready").boundingBox();
    expect(ready?.height ?? 0).toBeGreaterThanOrEqual(44);

    await expect(page.getByTestId("ai-header-badge")).toBeVisible();
  });
});
