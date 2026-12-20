/**
 * 场景目录接口：`GET /content`。
 *
 * 这里守两条线：
 * 1. 目录只暴露公开元数据（字段集合固定），供场景选择界面使用；
 * 2. 响应里**不得**出现任何线索原文 —— 目录是给还没入座的玩家看的。
 */

import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { listContentIds, loadContent } from "@rb/content";
import { GameServer } from "../src/core.js";
import { createHttpServer } from "../src/http.js";

const open: Array<() => void> = [];

afterEach(() => {
  while (open.length > 0) open.pop()?.();
});

async function startServer(): Promise<string> {
  const game = new GameServer({ roomTtlMs: 0 });
  const { http } = createHttpServer(game);
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  open.push(() => {
    game.close();
    http.close();
  });
  const { port } = http.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

const SUMMARY_KEYS = [
  "difficulty",
  "estimatedMinutes",
  "id",
  "simulated",
  "summary",
  "theme",
  "title",
  "turns",
] as const;

describe("GET /content", () => {
  it("列出全部场景，字段固定且都标注 simulated", async () => {
    const base = await startServer();
    const response = await fetch(`${base}/content`);

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");

    const body = (await response.json()) as { items: Array<Record<string, unknown>> };
    expect(body.items.map((item) => item.id)).toEqual(listContentIds());
    expect(body.items).toHaveLength(5);

    for (const item of body.items) {
      expect(Object.keys(item).sort()).toEqual([...SUMMARY_KEYS]);
      expect(item.simulated).toBe(true);
      expect(typeof item.theme).toBe("string");
      expect(["入门", "进阶", "挑战"]).toContain(item.difficulty);
    }
  });

  it("响应里没有线索原文、语句卡与答案", async () => {
    const base = await startServer();
    const text = await (await fetch(`${base}/content`)).text();

    for (const id of listContentIds()) {
      const loaded = loadContent(id);
      if (!loaded.ok) throw new Error(loaded.errors.join("; "));
      const { document } = loaded.value;

      for (const role of ["a", "b"] as const) {
        for (const clue of document.roles[role].clues) {
          expect(text, `${id} 的线索泄漏到目录里`).not.toContain(clue.text);
        }
      }
      for (const card of document.statementCards) {
        expect(text, `${id} 的语句卡泄漏到目录里`).not.toContain(card.text);
      }
      expect(text).not.toContain(document.debrief.prompt);
    }
  });

  it("未知路径仍然 404", async () => {
    const base = await startServer();
    const response = await fetch(`${base}/nope`);
    expect(response.status).toBe(404);
  });
});
