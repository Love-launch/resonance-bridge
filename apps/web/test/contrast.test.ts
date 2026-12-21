import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * 配色的可访问性回归（W3-5）。
 *
 * 直接从 `src/styles.css` 读 CSS 变量算 WCAG 对比度：
 * 正文/次要文字 ≥ 4.5:1，非文字（焦点环）≥ 3:1。
 * 这样改配色的人不用装插件也能在 CI 里被拦住。
 *
 * 「晨雾河谷」浅色主题把主按钮改成了深青底 + 近白字，
 * 因此这里校验的是 `--on-accent` 与 `--accent` 的组合，
 * 而不是旧主题写死的深色按钮字。
 */
const css = readFileSync(fileURLToPath(new URL("../src/styles.css", import.meta.url)), "utf8");

const vars = new Map<string, string>();
for (const match of css.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})/g)) {
  const [, name, value] = match;
  if (name && value) vars.set(name, value);
}

function token(name: string): string {
  const value = vars.get(name);
  if (!value) throw new Error(`styles.css 里找不到变量 --${name}`);
  return value;
}

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const clean = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((index) => channel(Number.parseInt(clean.slice(index, index + 2), 16)));
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

function contrast(foreground: string, background: string): number {
  const [high, low] = [luminance(foreground), luminance(background)].sort((left, right) => right - left);
  return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
}

describe("配色对比度", () => {
  const textPairs: Array<[string, string, string]> = [
    ["正文 / 页面底色", "text", "bg"],
    ["正文 / 卡片底色", "text", "panel"],
    ["正文 / 内层底色", "text", "panel-2"],
    ["次要文字 / 页面底色", "muted", "bg"],
    ["次要文字 / 卡片底色", "muted", "panel"],
    ["次要文字 / 内层底色", "muted", "panel-2"],
    ["强调色文字 / 卡片底色", "accent", "panel"],
    ["强调色文字 / 强调浅底", "accent-strong", "accent-soft"],
    ["警示文字 / 卡片底色", "warn", "panel"],
    ["警示文字 / 警示浅底", "warn", "warn-soft"],
    ["对方标签 / 卡片底色", "peer", "panel"],
    ["对方标签 / 对方浅底", "peer", "peer-soft"],
    ["主按钮文字 / 主色底", "on-accent", "accent"],
    ["AI 徽标文字 / AI 底色", "on-accent", "peer"],
  ];

  for (const [label, foreground, background] of textPairs) {
    it(`${label} ≥ 4.5:1`, () => {
      expect(contrast(token(foreground), token(background))).toBeGreaterThanOrEqual(4.5);
    });
  }

  it("主按钮用 --on-accent 压在主色上，而不是写死深色字", () => {
    // 浅色主题里 accent 是深青底，字必须是近白；写死 #07201c 会在这里失败
    expect(css).toMatch(/button\s*\{[^}]*color:\s*var\(--on-accent\)/);
  });

  it("焦点环在页面底色与卡片底色上都 ≥ 3:1", () => {
    expect(contrast(token("focus"), token("bg"))).toBeGreaterThanOrEqual(3);
    expect(contrast(token("focus"), token("panel"))).toBeGreaterThanOrEqual(3);
  });

  it("焦点环真的挂在 :focus-visible 上，且不是 1px 细线", () => {
    expect(css).toContain(":focus-visible");
    expect(css).toMatch(/outline:\s*2px solid var\(--focus\)/);
  });

  it("禁用按钮不会淡到读不清（不透明度 ≥ 0.5）", () => {
    const disabled = /button:disabled\s*\{[^}]*opacity:\s*([0-9.]+)/.exec(css);
    expect(disabled).not.toBeNull();
    expect(Number(disabled?.[1])).toBeGreaterThanOrEqual(0.5);
  });

  it("AI 与 SIMULATED 徽标不只靠颜色区分（各自带形状记号）", () => {
    // 色盲或灰度环境下，实心点 / 菱形仍然能区分「AI 陪练」与「模拟内容」
    expect(css).toMatch(/\.badge-ai::before\s*\{[^}]*border-radius:\s*50%/);
    expect(css).toMatch(/\.badge-sim::before\s*\{[^}]*transform:\s*rotate\(45deg\)/);
  });
});
