import { expect, test } from "@playwright/test";

/**
 * 信息隔离（W5-8 / W6-3）：界面层「看不到对方线索」+ 帧层「根本没收到对方线索」。
 *
 * 服务端与 testkit 已经保证投影白名单，这里补的是运行时事实：
 *
 * 1. 帧层：在页面脚本之前包一层 `window.WebSocket`，把所有**入站帧原文**记进
 *    `window.__rbFrames`。断言任一方的帧里都不出现对方的线索文本——这一层不看渲染，
 *    即使将来界面漏渲染成隐藏节点也照样能抓住。
 *    同一层还覆盖线索 **id** 与 **constraint**（段 + 走法）：对方的线索 id 不能出现在我的帧里，
 *    帧里出现的 (段, 走法) 组合必须正好是我自己线索上的那些。只比文本不够——
 *    对方线索一旦以 id 或约束的形式漏下来，客户端就能在本地推算走法。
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

    /* ---------- 帧层断言：线索 id ---------- */

    const cluesInA = collectClues(framesA);
    const cluesInB = collectClues(framesB);

    // 对照：自己的三条线索确实经帧下发，且能与界面上的原文对上号
    const myIdsA = idsForTexts(cluesInA, cluesA);
    const myIdsB = idsForTexts(cluesInB, cluesB);
    expect(myIdsA).toHaveLength(3);
    expect(myIdsB).toHaveLength(3);

    // 帧里出现的线索 id 必须全部是我自己的；多出任何一个，说明投影把对方的 id 带了下来
    expect(new Set(idsOf(cluesInA))).toEqual(new Set(myIdsA));
    expect(new Set(idsOf(cluesInB))).toEqual(new Set(myIdsB));

    // 对方那一侧的线索 id 不得以任何形式出现在我的帧里
    for (const id of myIdsB) expect(framesAJoined).not.toContain(id);
    for (const id of myIdsA) expect(framesBJoined).not.toContain(id);

    /* ---------- 帧层断言：constraint ---------- */

    // 走法键本身是公开信息（`publicSegments[].choices`），所以不能拿单个字符串判泄漏；
    // 这里比的是「(段, 走法) 成对挂在**我的线索**上」这件事：
    // 我的帧里出现的约束组合必须正好等于我自己线索上的组合，多一组就是对方的约束漏了。
    const myConstraintsA = constraintsOf(cluesInA, myIdsA);
    const myConstraintsB = constraintsOf(cluesInB, myIdsB);
    expect(myConstraintsA.size).toBeGreaterThan(0); // 对照：本场景我的线索确实带约束
    expect(myConstraintsB.size).toBeGreaterThan(0);

    expect(constraintKeysOf(cluesInA)).toEqual(myConstraintsA);
    expect(constraintKeysOf(cluesInB)).toEqual(myConstraintsB);

    // 对方独有的约束组合若出现在我的帧里，指定段落就等于被提前告知了
    for (const key of myConstraintsB) {
      if (myConstraintsA.has(key)) continue; // 两侧同段同走法是公开信息的巧合，不算泄漏
      expect(constraintKeysOf(cluesInA).has(key)).toBe(false);
    }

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

/** 帧里的一条线索对象（只取断言要用的字段）。 */
interface ClueInFrame {
  id: string;
  text: string;
  constraint?: { segment: number; choice: string };
}

/**
 * 从入站帧原文里还原线索对象：递归找「id + text + requiresEvidence」三件套。
 *
 * 直接看 JSON 结构，不依赖界面渲染，也不依赖线索挂在哪个字段下——
 * 哪怕将来换成 `view.patch` 只带增量，只要线索对象进了帧就会被抓到。
 */
function collectClues(frames: string[]): ClueInFrame[] {
  const found: ClueInFrame[] = [];
  const seen = new Set<string>();

  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (!node || typeof node !== "object") return;

    const record = node as Record<string, unknown>;
    if (
      typeof record.id === "string" &&
      typeof record.text === "string" &&
      typeof record.requiresEvidence === "boolean"
    ) {
      const constraint = record.constraint as { segment?: unknown; choice?: unknown } | undefined;
      const clue: ClueInFrame = {
        id: record.id,
        text: record.text,
        ...(constraint && typeof constraint.segment === "number" && typeof constraint.choice === "string"
          ? { constraint: { segment: constraint.segment, choice: constraint.choice } }
          : {}),
      };
      const key = JSON.stringify(clue);
      if (!seen.has(key)) {
        seen.add(key);
        found.push(clue);
      }
      return; // 线索对象内部不再下钻，避免把同一份数据重复计数
    }

    for (const value of Object.values(record)) walk(value);
  };

  for (const frame of frames) {
    try {
      walk(JSON.parse(frame) as unknown);
    } catch {
      // 非 JSON 帧（正常不会出现）直接跳过，不影响隔离判定
    }
  }
  return found;
}

/** 帧里出现过的全部线索 id。 */
function idsOf(clues: ClueInFrame[]): string[] {
  return clues.map((clue) => clue.id);
}

/** 用界面上的线索原文反查帧里的线索 id，得到「我这一侧」的 id 基准。 */
function idsForTexts(clues: ClueInFrame[], texts: string[]): string[] {
  return texts.map((text) => {
    const hit = clues.find((clue) => clue.text === text);
    expect(hit, `界面上的线索「${text}」没有出现在入站帧里`).toBeTruthy();
    return (hit as ClueInFrame).id;
  });
}

/** 只保留属于 `ownIds` 的线索上的约束组合。 */
function constraintsOf(clues: ClueInFrame[], ownIds: string[]): Set<string> {
  const own = new Set(ownIds);
  const keys = new Set<string>();
  for (const clue of clues) {
    if (!own.has(clue.id) || !clue.constraint) continue;
    keys.add(`${clue.constraint.segment}:${clue.constraint.choice}`);
  }
  return keys;
}

/** 帧里出现过的全部约束组合（不区分归属）。 */
function constraintKeysOf(clues: ClueInFrame[]): Set<string> {
  const keys = new Set<string>();
  for (const clue of clues) {
    if (!clue.constraint) continue;
    keys.add(`${clue.constraint.segment}:${clue.constraint.choice}`);
  }
  return keys;
}
