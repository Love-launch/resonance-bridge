import { expect, test } from "@playwright/test";

/**
 * 双浏览器跑完一局：两个独立上下文 = 两名玩家，各自只有自己的投影。
 *
 * 断言的是「玩家实际看到什么」：房间码、阶段、对方发言、结算与复盘。
 */
test("两名玩家在两个浏览器里完成一局", async ({ browser }) => {
  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const playerA = await contextA.newPage();
  const playerB = await contextB.newPage();

  try {
    // 1. A 建房，拿到 6 位房间码
    await playerA.goto("/");
    await playerA.getByLabel("你的名字").fill("玩家A");
    await playerA.getByTestId("create-room").click();
    const code = (await playerA.getByTestId("room-code").textContent())?.trim() ?? "";
    expect(code).toMatch(/^[A-Z0-9]{6}$/);

    // 2. B 用房间码加入，双方各自看到自己的线索
    await playerB.goto("/");
    await playerB.getByLabel("你的名字").fill("玩家B");
    await playerB.getByLabel("6 位房间码").fill(code);
    await playerB.getByTestId("join-room").click();
    await expect(playerB.getByTestId("room-code")).toHaveText(code);
    await expect(playerB.getByTestId("phase")).toHaveText("等待对方加入");
    await expect(playerA.getByText("在线")).toBeVisible();

    // 3. 双方就绪 → A 开局
    await playerA.getByTestId("ready").click();
    await playerB.getByTestId("ready").click();
    await expect(playerA.getByTestId("phase")).toHaveText("双方已就绪");
    await expect(playerB.getByTestId("phase")).toHaveText("双方已就绪");

    await playerA.getByTestId("start").click();
    await expect(playerA.getByTestId("phase")).toHaveText("进行中");
    await expect(playerB.getByTestId("phase")).toHaveText("进行中");

    // 4. A 用语句卡发言：A 看到「你」，B 看到「对方」，文字一致
    await playerA.getByTestId("card-card-say-1").click();
    await expect(playerA.getByTestId("spoken-0")).toContainText("你");
    await expect(playerA.getByTestId("spoken-0")).toContainText("我这边第一段是石料");
    await expect(playerB.getByTestId("spoken-0")).toContainText("对方");
    await expect(playerB.getByTestId("spoken-0")).toContainText("我这边第一段是石料");

    // 5. A 指定第 1 段，B 提交桥梁（默认选项即为正确解）
    await playerA.getByTestId("assign-submit-1").click();
    await expect(playerB.getByTestId("submit-1")).toHaveValue("stone");

    await playerB.getByTestId("submit-bridge").click();
    await expect(playerA.getByTestId("phase")).toHaveText("已结算");
    await expect(playerB.getByTestId("phase")).toHaveText("已结算");

    // 6. 复盘到达，B 标记已读
    await expect(playerA.getByTestId("debrief-prompt")).toBeVisible();
    await expect(playerB.getByTestId("debrief-prompt")).toBeVisible();
    await playerB.getByTestId("ack").click();
    await expect(playerB.getByTestId("ack")).toHaveText("已标记为已读");

    // 全程没有协议错误
    await expect(playerA.locator(".errors")).toHaveCount(0);
    await expect(playerB.locator(".errors")).toHaveCount(0);
  } finally {
    await contextA.close();
    await contextB.close();
  }
});
