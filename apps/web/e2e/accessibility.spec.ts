import { expect, test } from "@playwright/test";

/**
 * 可访问性基础项（W3-5）：键盘可操作、焦点可见、语义标签。
 *
 * 不引入额外的无障碍扫描依赖：只断言「不用鼠标也能进去」和「焦点有可见的环」，
 * 其余语义（role / aria-* / 名称）直接读 DOM。配色对比度由 `test/contrast.test.ts` 守。
 */
test("只用键盘就能进入房间，焦点环始终可见", async ({ page }) => {
  await page.goto("/");

  // 入口是异步渲染的（场景目录 / WebSocket 状态会先后到达），先等表单就绪再按 Tab
  await expect(page.getByLabel("你的名字")).toBeVisible();

  // 1. 键盘可以走到名字输入框（语义标签由 <label htmlFor> 关联）
  const reachedName = await tabUntilId(page, "name", 12);
  expect(reachedName).toBe(true);

  const inputOutline = await outlineOf(page);
  expect(inputOutline.style).toBe("solid");
  expect(inputOutline.width).toBe("2px");

  await page.keyboard.type("玩家键盘");

  // 2. 再按一次 Tab 落到「创建房间」，焦点环同样存在
  await page.keyboard.press("Tab");
  const second = await activeElement(page);
  expect(second.testId).toBe("create-room");
  const buttonOutline = await outlineOf(page);
  expect(buttonOutline.style).toBe("solid");
  expect(buttonOutline.width).toBe("2px");

  // 3. 回车即建房：键盘可以完成完整入口流程
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("room-code")).toHaveText(/^[A-Z0-9]{6}$/);

  // 4. 语义标签：main 地标、阶段播报、两个带名称的列表
  await expect(page.getByRole("main")).toHaveCount(1);
  const phase = page.getByTestId("phase");
  await expect(phase).toHaveAttribute("role", "status");
  await expect(phase).toHaveAttribute("aria-live", "polite");
  await expect(page.getByRole("list", { name: "你的线索，只有你能看到" })).toHaveCount(1);
  await expect(page.getByRole("list", { name: "桥梁六段的公开进度" })).toHaveCount(1);

  // 5. Tab 能走到「我已就绪」，且回车可切换 aria-pressed
  const reached = await tabUntil(page, "ready", 6);
  expect(reached).toBe(true);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("ready")).toHaveAttribute("aria-pressed", "true");
});

async function activeElement(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const element = document.activeElement;
    return {
      tag: element?.tagName ?? "",
      id: element?.getAttribute("id") ?? "",
      testId: element?.getAttribute("data-testid") ?? "",
    };
  });
}

async function outlineOf(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const element = document.activeElement;
    if (!element) return { style: "", width: "" };
    const computed = getComputedStyle(element);
    return { style: computed.outlineStyle, width: computed.outlineWidth };
  });
}

/** 连续 Tab，直到落到指定 data-testid 上；返回是否在步数内到达。 */
async function tabUntil(page: import("@playwright/test").Page, testId: string, steps: number): Promise<boolean> {
  for (let index = 0; index < steps; index += 1) {
    await page.keyboard.press("Tab");
    const current = await activeElement(page);
    if (current.testId === testId) return true;
  }
  return false;
}

/** 连续 Tab，直到落到指定 id 上（入口表单用 id 关联 label）。 */
async function tabUntilId(page: import("@playwright/test").Page, id: string, steps: number): Promise<boolean> {
  for (let index = 0; index < steps; index += 1) {
    await page.keyboard.press("Tab");
    const current = await activeElement(page);
    if (current.id === id) return true;
  }
  return false;
}
