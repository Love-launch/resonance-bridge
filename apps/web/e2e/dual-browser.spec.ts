import { expect, test } from "@playwright/test";

/**
 * 双浏览器跑完一局：两个独立上下文 = 两名玩家，各自只有自己的投影。
 *
 * 断言的是「玩家实际看到什么」：房间码、阶段、对方发言、公开进度、结算与复盘。
 *
 * 这一局同时是**限流校准的测量样本**（W3-3）：脚本会把整局的发言连发、
 * 指定与提交都跑一遍，并在结尾打印 `[calibration]` 一行时间数据。
 * 只要中途撞到限流，页面上的 `.errors` 就会非空，测试即失败——
 * 因此它同时守住「一局真实节奏不该被限流打断」。
 */
test("两名玩家在两个浏览器里完成一局", async ({ browser }) => {
  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const playerA = await contextA.newPage();
  const playerB = await contextB.newPage();

  const marks: Array<{ at: number; who: "a" | "b"; kind: "speak" | "assign" | "submit" | "ack" | "other" }> = [];
  const start = Date.now();
  const mark = (who: "a" | "b", kind: (typeof marks)[number]["kind"]) => {
    marks.push({ at: Date.now() - start, who, kind });
  };

  try {
    // 1. A 建房，拿到 6 位房间码
    await playerA.goto("/");
    await playerA.getByLabel("你的名字").fill("玩家A");
    await playerA.getByTestId("create-room").click();
    mark("a", "other");
    const code = (await playerA.getByTestId("room-code").textContent())?.trim() ?? "";
    expect(code).toMatch(/^[A-Z0-9]{6}$/);

    // 2. B 用房间码加入，双方各自看到自己的线索
    await playerB.goto("/");
    await playerB.getByLabel("你的名字").fill("玩家B");
    await playerB.getByLabel("6 位房间码").fill(code);
    await playerB.getByTestId("join-room").click();
    await expect(playerB.getByTestId("room-code")).toHaveText(code);
    await expect(playerB.getByTestId("phase")).toHaveText("等待对方加入");
    await expect(playerA.getByTestId("room-scene")).toContainText("涨水的河");
    await expect(playerA.getByText("在线")).toBeVisible();

    // 3. 双方就绪 → A 开局
    await playerA.getByTestId("ready").click();
    mark("a", "other");
    await playerB.getByTestId("ready").click();
    mark("b", "other");
    await expect(playerA.getByTestId("phase")).toHaveText("双方已就绪");
    await expect(playerB.getByTestId("phase")).toHaveText("双方已就绪");

    await playerA.getByTestId("start").click();
    mark("a", "other");
    await expect(playerA.getByTestId("phase")).toHaveText("进行中");
    await expect(playerB.getByTestId("phase")).toHaveText("进行中");

    // 4. A 连发 6 张卡（这就是限流需要容纳的峰值：3 条线索 + 3 次追问/复述）
    const burstA = [
      "card-card-say-1",
      "card-card-say-2",
      "card-card-say-3",
      "card-card-echo-1",
      "card-card-echo-2",
      "card-card-ask-clue",
    ];
    for (const card of burstA) {
      await playerA.getByTestId(card).click();
      mark("a", "speak");
    }
    await expect(playerA.getByTestId("spoken-0")).toContainText("你");
    await expect(playerA.getByTestId("spoken-0")).toContainText("我这边第一段是石料");
    await expect(playerB.getByTestId("spoken-0")).toContainText("对方");
    await expect(playerB.getByTestId("spoken-0")).toContainText("我这边第一段是石料");
    await expect(playerA.locator(".transcript li")).toHaveCount(6);

    // 5. B 回应两张卡，双方都看到 8 条发言
    await playerB.getByTestId("card-card-ask-open").click();
    mark("b", "speak");
    await playerB.getByTestId("card-card-echo-2").click();
    mark("b", "speak");
    await expect(playerA.locator(".transcript li")).toHaveCount(8);
    await expect(playerB.locator(".transcript li")).toHaveCount(8);

    // 6. A 确认自己那三段，B 确认剩下一段，公开进度逐段补齐
    for (const index of [1, 2, 3]) {
      await playerA.getByTestId(`assign-submit-${index}`).click();
      mark("a", "assign");
    }
    await expect(playerB.getByTestId("assign-submit-1")).toHaveCount(0);
    for (const index of [4, 5, 6]) {
      await playerB.getByTestId(`assign-submit-${index}`).click();
      mark("b", "assign");
    }
    await expect(playerA.locator(".segments")).not.toContainText("未指定");

    // 7. B 提交桥梁（默认选项即为正确解）→ 双方结算
    await playerB.getByTestId("submit-bridge").click();
    mark("b", "submit");
    await expect(playerA.getByTestId("phase")).toHaveText("已结算");
    await expect(playerB.getByTestId("phase")).toHaveText("已结算");
    await expect(playerA.locator(".segments li.confirmed")).toHaveCount(6);

    // 8. 复盘到达，B 标记已读
    await expect(playerA.getByTestId("debrief-prompt")).toBeVisible();
    await expect(playerB.getByTestId("debrief-prompt")).toBeVisible();
    await playerB.getByTestId("ack").click();
    mark("b", "ack");
    await expect(playerB.getByTestId("ack")).toHaveText("已标记为已读");

    // 全程没有协议错误（含限流）：一局正常节奏不该被拦
    await expect(playerA.locator(".errors")).toHaveCount(0);
    await expect(playerB.locator(".errors")).toHaveCount(0);

    // 校准数据：整局耗时、单侧发言连发跨度、各座位动作数
    const span = (who: "a" | "b", kind: string) => {
      const hits = marks.filter((item) => item.who === who && item.kind === kind);
      return hits.length > 1 ? hits[hits.length - 1]!.at - hits[0]!.at : 0;
    };
    const calibration = {
      wholeGameMs: Date.now() - start,
      actions: marks.length,
      speechBurstMs: { a: span("a", "speak"), b: span("b", "speak") },
      speechCount: {
        a: marks.filter((item) => item.who === "a" && item.kind === "speak").length,
        b: marks.filter((item) => item.who === "b" && item.kind === "speak").length,
      },
      actionCount: {
        a: marks.filter((item) => item.who === "a").length,
        b: marks.filter((item) => item.who === "b").length,
      },
    };
    console.log(`[calibration] ${JSON.stringify(calibration)}`);
  } finally {
    await contextA.close();
    await contextB.close();
  }
});
