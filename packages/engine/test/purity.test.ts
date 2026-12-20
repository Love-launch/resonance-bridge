import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * 架构 §4.1 的四个约束靠静态扫描强制，而不是只写在注释里：
 * 引擎源码不得出现 IO、时钟、随机源，也不得反向依赖 content。
 */
const SRC_DIR = fileURLToPath(new URL("../src/", import.meta.url));

const FORBIDDEN: Array<{ pattern: RegExp; why: string }> = [
  { pattern: /from\s+["']node:/, why: "不得 import node: 内置模块（IO / 时钟 / 文件）" },
  { pattern: /require\(/, why: "不得使用 CommonJS require" },
  { pattern: /Date\.now|new Date\(/, why: "不得读时钟，时间由 ctx.now 传入" },
  { pattern: /Math\.random|randomUUID|getRandomValues/, why: "不得取随机，随机种子由调用方传入" },
  { pattern: /process\.(env|argv)/, why: "不得读进程环境" },
  { pattern: /@rb\/content/, why: "引擎不得依赖 content 包（保持 engine → protocol 单向）" },
];

function sources(): Array<{ file: string; text: string }> {
  return readdirSync(SRC_DIR)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => ({ file: name, text: readFileSync(join(SRC_DIR, name), "utf8") }));
}

describe("纯函数约束", () => {
  it("src 目录里没有 IO / 时钟 / 随机 / 环境依赖", () => {
    const files = sources();
    expect(files.length).toBeGreaterThan(3);

    for (const { file, text } of files) {
      for (const rule of FORBIDDEN) {
        expect(rule.pattern.test(text), `${file} 违反了「${rule.why}」`).toBe(false);
      }
    }
  });
});
