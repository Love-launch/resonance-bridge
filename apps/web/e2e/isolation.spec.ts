import { expect, test } from "@playwright/test";

/**
 * 信息隔离（W5-8 / W6-3）：界面层「看不到对方线索」+ 帧层「根本没收到对方线索」。
 *
 * 服务端与 testkit 已经保证投影白名单，这里补的是运行时事实：
 *
 * 1. 帧层：在页面脚本之前包一层 `window.WebSocket`，把所有**入站帧原文**记进
 *    `window.__rbFrames`。断言任一方的帧里都不出现对方的线索文本——这一层不看渲染，
 *    即使将来界面漏渲染成隐藏节点也照样能抓住。
 * 2. 界面层：两浏览器各自只渲染自己那三条线索，对方线索原文不出现在正文里。
 *
 * 两条断言都带对照：自己的线索必须出现在自己的帧与页面里，避免「两边都空」也通过。
 */
test("两侧的 WebSocket 帧与界面上都不含对方线索", async ({ browser }) => {
  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  await contextA.addInitScript(recordInboundFrames);
  await contextB.addInitScript(recordInboundFrames);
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

    /* ---------- 帧层断言 ---------- */

    const framesA = await inboundFrames(playerA);
    const framesB = await inboundFrames(playerB);

    // 对照：确实记到了帧，而且自己的线索确实经帧下发（否则下面的「不含」是空断言）
    expect(framesA.length).toBeGreaterThan(0);
    expect(framesB.length).toBeGreaterThan(0);
    for (const text of cluesA) expect(framesA.join("\n")).toContain(text);
    for (const text of cluesB) expect(framesB.join("\n")).toContain(text);

    const framesAJoined = framesA.join("\n");
    const framesBJoined = framesB.join("\n");
    for (const text of cluesB) expect(framesAJoined).not.toContain(text);
    for (const text of cluesA) expect(framesBJoined).not.toContain(text);

    /* ---------- 界面层断言 ---------- */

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

/** 页内执行：把入站帧原文收集到 `window.__rbFrames`。只观测，不改动产品行为。 */
function recordInboundFrames(): void {
  const key = "__rbFrames";
  const frames: string[] = [];
  (window as unknown as Record<string, unknown>)[key] = frames;

  const Original = window.WebSocket;
  class RecordingSocket extends Original {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      this.addEventListener("message", (event: MessageEvent) => {
        if (typeof event.data === "string") frames.push(event.data);
      });
    }
  }
  window.WebSocket = RecordingSocket as unknown as typeof WebSocket;
}

/** 取出页面里记录到的入站帧。 */
function inboundFrames(page: import("@playwright/test").Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __rbFrames?: string[] }).__rbFrames ?? []);
}
