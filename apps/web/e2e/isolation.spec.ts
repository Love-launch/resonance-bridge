import { expect, test } from "@playwright/test";

/**
 * 信息隔离（W5-8）：界面层面「看不到对方线索」。
 *
 * 服务端与 testkit 已经保证了投影白名单，这里补的是**玩家实际看到什么**：
 * 两个浏览器各自只渲染自己那三条线索，对方的线索原文不出现在任何一侧的正文里。
 */
test("两名玩家的界面上都看不到对方的线索", async ({ browser }) => {
  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const playerA = await contextA.newPage();
  const playerB = await contextB.newPage();

  try {
    await playerA.goto("/");
    await playerA.getByLabel("你的名字").fill("玩家A");
    await playerA.getByTestId("create-room").click();
    const code = (await playerA.getByTestId("room-code").textContent())?.trim() ?? "";
    expect(code).toMatch(/^[A-Z0-9]{6}$/);

    await playerB.goto("/");
    await playerB.getByLabel("你的名字").fill("玩家B");
    await playerB.getByLabel("6 位房间码").fill(code);
    await playerB.getByTestId("join-room").click();
    await expect(playerB.getByTestId("room-code")).toHaveText(code);

    // 开局后线索才下发；两侧各三条
    await playerA.getByTestId("ready").click();
    await playerB.getByTestId("ready").click();
    await playerA.getByTestId("start").click();
    await expect(playerA.getByTestId("phase")).toHaveText("进行中");
    await expect(playerB.getByTestId("phase")).toHaveText("进行中");

    const cluesA = await playerA.locator(".clues li p").allTextContents();
    const cluesB = await playerB.locator(".clues li p").allTextContents();
    expect(cluesA).toHaveLength(3);
    expect(cluesB).toHaveLength(3);

    // 两侧线索不应有交集：否则这条断言本身就失效了
    expect(cluesA.filter((text) => cluesB.includes(text))).toEqual([]);

    const bodyA = await playerA.locator("body").innerText();
    const bodyB = await playerB.locator("body").innerText();
    for (const text of cluesB) expect(bodyA).not.toContain(text);
    for (const text of cluesA) expect(bodyB).not.toContain(text);

    // 自己的线索必须看得到（负例之外的对照，避免「两边都空」也通过）
    for (const text of cluesA) expect(bodyA).toContain(text);
    for (const text of cluesB) expect(bodyB).toContain(text);
  } finally {
    await contextA.close();
    await contextB.close();
  }
});
