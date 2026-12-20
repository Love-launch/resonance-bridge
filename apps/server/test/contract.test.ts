/**
 * 文档 ↔ 代码契约（W5-7）。
 *
 * 公开文档里写了具体数字（错误码表、48 字、8 KiB、30 分钟 TTL、限流阈值），
 * 这些数字散落在代码常量与 markdown 两处，改一边忘另一边就会让文档变成谎话。
 * 这里把「文档必须包含什么」变成测试：改常量不改文档，CI 直接红。
 *
 * 只做**存在性**校验，不比对整段措辞——文档可以改写，但事实不能漂移。
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_TURNS,
  ERROR_CODES,
  MAX_FREE_TEXT_CODE_POINTS,
  MAX_MESSAGE_BYTES,
  SEGMENT_COUNT,
} from "@rb/protocol";
import { DEFAULT_REPLY_TTL_MS, DEFAULT_ROOM_TTL_MS, MAX_REPLIES_PER_ROOM } from "../src/core.js";
import { DEFAULT_ACTION_RULE, DEFAULT_ENTRY_RULE, DEFAULT_SPEAK_RULE } from "../src/rate.js";

function docs(name: string): string {
  return readFileSync(new URL(`../../../docs/${name}`, import.meta.url), "utf8");
}

const protocol = docs("protocol.md");
const architecture = docs("architecture.md");

describe("错误码表", () => {
  it("代码里的每个错误码都在 protocol.md §4 表格里有一行", () => {
    const missing = ERROR_CODES.filter((code) => !protocol.includes(`\`${code}\``));
    expect(missing).toEqual([]);
  });

  it("表格里没有代码中不存在的错误码", () => {
    const rows = [...protocol.matchAll(/^\| `(E_[A-Z_]+)` \|/gm)].map((match) => match[1]);
    expect(new Set(rows)).toEqual(new Set(ERROR_CODES));
  });
});

describe("协议常量", () => {
  it("自由文本上限与文档一致（48）", () => {
    expect(MAX_FREE_TEXT_CODE_POINTS).toBe(48);
    expect(protocol).toContain(`${MAX_FREE_TEXT_CODE_POINTS} 字`);
    expect(architecture).toContain(`${MAX_FREE_TEXT_CODE_POINTS} 个 Unicode 码点`);
  });

  it("单帧体积与文档一致（8 KiB）", () => {
    expect(MAX_MESSAGE_BYTES).toBe(8 * 1024);
    expect(protocol).toContain(`${MAX_MESSAGE_BYTES / 1024} KiB`);
    expect(architecture).toContain(`${MAX_MESSAGE_BYTES / 1024} KiB`);
  });

  it("回合上限与段落数与文档一致", () => {
    expect(architecture).toContain(`${DEFAULT_TURNS} 次发言`);
    expect(SEGMENT_COUNT).toBe(6);
    // 协议与架构都用「六段」这个中文写法
    expect(protocol).toContain("六段");
    expect(architecture).toContain("六段");
  });
});

describe("运行参数", () => {
  it("房间 TTL 与文档一致（30 分钟）", () => {
    expect(DEFAULT_ROOM_TTL_MS / 60_000).toBe(30);
    expect(architecture).toContain(`${DEFAULT_ROOM_TTL_MS / 60_000} 分钟`);
  });

  it("入口限流阈值与文档一致", () => {
    const text = `${DEFAULT_ENTRY_RULE.limit} 次 / ${DEFAULT_ENTRY_RULE.windowMs / 1000} 秒`;
    expect(architecture).toContain(text);
  });

  it("动作与发言限流阈值与文档一致", () => {
    expect(architecture).toContain(`${DEFAULT_ACTION_RULE.limit} 次 / ${DEFAULT_ACTION_RULE.windowMs / 1000} 秒 / 座位`);
    expect(architecture).toContain(`${DEFAULT_SPEAK_RULE.limit} 次 / ${DEFAULT_SPEAK_RULE.windowMs / 1000} 秒 / 座位`);
  });

  it("幂等回复缓存参数与文档一致", () => {
    expect(architecture).toContain(`${DEFAULT_REPLY_TTL_MS / 60_000} 分钟 TTL`);
    expect(architecture).toContain(`${MAX_REPLIES_PER_ROOM} 条上限`);
  });
});
