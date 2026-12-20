import { expect, test } from "@playwright/test";

/**
 * 混合沟通（W4-2，D5=C）：
 *
 * - 建房时打开「允许自由文本」，双方都能发 ≤48 字；
 * - 入站审核在生成消息前执行：命中时页面只多一条中性提示，
 *   对话记录不变，也不消耗回合；
 * - 关闭开关的房间只开放语句卡。
 */
test("开启自由文本后双方都能发；审核命中的内容不进入房间记录", async ({ browser }) => {
  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const playerA = await contextA.newPage();
  const playerB = await contextB.newPage();

  try {
    // 1. A 建房时打开自由文本开关
    await playerA.goto("/");
    await playerA.getByLabel("你的名字").fill("玩家A");
    await playerA.getByTestId("free-text-toggle").check();
    await playerA.getByTestId("create-room").click();
    const code = (await playerA.getByTestId("room-code").textContent())?.trim() ?? "";
    expect(code).toMatch(/^[A-Z0-9]{6}$/);

    // 2. B 用房间码加入；开关是房间级的，加入方也看到可用
    await playerB.goto("/");
    await playerB.getByLabel("你的名字").fill("玩家B");
    await playerB.getByLabel("6 位房间码").fill(code);
    await playerB.getByTestId("join-room").click();
    await expect(playerB.getByTestId("room-code")).toHaveText(code);

    await playerA.getByTestId("ready").click();
    await playerB.getByTestId("ready").click();
    // 等两边投影都到「双方已就绪」再开局：两条连接的就绪事件到达顺序不保证
    await expect(playerA.getByTestId("phase")).toHaveText("双方已就绪");
    await expect(playerB.getByTestId("phase")).toHaveText("双方已就绪");
    await playerA.getByTestId("start").click();
    await expect(playerA.getByTestId("phase")).toHaveText("进行中");

    // 3. 48 字刚好可发，双方都看到
    const exactly48 = "把每一段的材料和理由都讲清楚".repeat(4).slice(0, 48);
    expect(Array.from(exactly48)).toHaveLength(48);
    await expect(playerA.getByTestId("speak-text")).toBeVisible();
    await playerA.getByTestId("speak-text").fill(exactly48);
    await expect(playerA.getByTestId("text-count")).toHaveText("48/48");
    await playerA.getByTestId("speak-text-submit").click();

    await expect(playerA.getByTestId("spoken-0")).toContainText(exactly48);
    await expect(playerB.getByTestId("spoken-0")).toContainText(exactly48);

    // 4. 命中审核的内容：中性提示、对话记录不增加
    await playerA.getByTestId("speak-text").fill("加我微信 abc12345");
    await playerA.getByTestId("speak-text-submit").click();
    await expect(playerA.locator(".errors")).toContainText("没有通过发送前检查");
    await expect(playerA.locator(".transcript li")).toHaveCount(1);
    await expect(playerB.locator(".transcript li")).toHaveCount(1);

    // 5. 对方（另一侧）同样受审核约束
    await playerB.getByTestId("speak-text").fill("看这个 https://example.com");
    await playerB.getByTestId("speak-text-submit").click();
    await expect(playerB.locator(".errors")).toContainText("没有通过发送前检查");
    await expect(playerB.locator(".transcript li")).toHaveCount(1);

    // 6. 之后的正常发言仍然可用，且回合只按成功发言计
    await playerB.getByTestId("speak-text").fill("我这边第四段是钢");
    await playerB.getByTestId("speak-text-submit").click();
    await expect(playerB.locator(".transcript li")).toHaveCount(2);
    await expect(playerA.locator(".transcript li")).toHaveCount(2);
  } finally {
    await contextA.close();
    await contextB.close();
  }
});

test("未开启自由文本的房间只开放语句卡", async ({ browser }) => {
  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const playerA = await contextA.newPage();
  const playerB = await contextB.newPage();

  try {
    await playerA.goto("/");
    await playerA.getByLabel("你的名字").fill("玩家A");
    // 不勾选自由文本
    await playerA.getByTestId("create-room").click();
    const code = (await playerA.getByTestId("room-code").textContent())?.trim() ?? "";

    await playerB.goto("/");
    await playerB.getByLabel("你的名字").fill("玩家B");
    await playerB.getByLabel("6 位房间码").fill(code);
    await playerB.getByTestId("join-room").click();

    await playerA.getByTestId("ready").click();
    await playerB.getByTestId("ready").click();
    await expect(playerA.getByTestId("phase")).toHaveText("双方已就绪");
    await expect(playerB.getByTestId("phase")).toHaveText("双方已就绪");
    await playerA.getByTestId("start").click();

    await expect(playerA.getByTestId("phase")).toHaveText("进行中");
    await expect(playerA.getByTestId("free-text-off")).toBeVisible();
    await expect(playerA.getByTestId("speak-text")).toHaveCount(0);
    await expect(playerB.getByTestId("free-text-off")).toBeVisible();

    // 语句卡照常可用
    await playerA.getByTestId("card-card-ask-open").click();
    await expect(playerB.locator(".transcript li")).toHaveCount(1);
  } finally {
    await contextA.close();
    await contextB.close();
  }
});
