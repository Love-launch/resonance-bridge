/**
 * 防回归：运行期资产必须随**构建产物**发布，不能依赖仓库 `docs/` 或 CWD。
 *
 * 背景：线上部署只带构建产物，`docs/` 不存在，曾因此在 `validate.js` 里
 * `ENOENT docs/content-schema.json` 导致进程起不来。
 */

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CONTENT_DIR, SCHEMA_PATH, listContentIds, loadContent } from "../src/index.js";

const distRoot = fileURLToPath(new URL("../dist/", import.meta.url));

describe("运行期资产随构建产物发布", () => {
  it("dist 入口解析到的 schema 与内容包都在 dist 内，不指向 docs/", async () => {
    // 用构建产物入口断言（源码入口在 vitest 下会回落到源码旁的 schema/content）
    const built = await import("../dist/index.js");
    expect(built.SCHEMA_PATH.startsWith(distRoot)).toBe(true);
    expect(built.SCHEMA_PATH).not.toContain("/docs/");
    expect(existsSync(built.SCHEMA_PATH)).toBe(true);

    expect(built.CONTENT_DIR.startsWith(distRoot)).toBe(true);
    expect(built.CONTENT_DIR).not.toContain("/docs/");
    expect(readdirSync(built.CONTENT_DIR).filter((name) => name.endsWith(".json"))).toHaveLength(5);

    // 源码入口（vitest 直接跑）同样不能指向 docs/
    expect(SCHEMA_PATH).not.toContain("/docs/");
    expect(CONTENT_DIR).not.toContain("/docs/");
  });

  it("在仓库外的工作目录里也能加载全部场景（不依赖 CWD 与 docs）", () => {
    const entry = fileURLToPath(new URL("../dist/index.js", import.meta.url));
    const output = execFileSync(
      process.execPath,
      [
        "-e",
        `import(${JSON.stringify(entry)}).then((m) => {
          const ids = m.listContentIds();
          const loaded = ids.map((id) => m.loadContent(id));
          const bad = loaded.filter((item) => !item.ok);
          if (bad.length > 0) throw new Error(JSON.stringify(bad[0].errors));
          if (!m.SCHEMA_PATH.includes("/dist/")) throw new Error("schema 不在 dist 内：" + m.SCHEMA_PATH);
          console.log("ok:" + ids.length);
        })`,
      ],
      { cwd: tmpdir(), encoding: "utf8" },
    );
    expect(output.trim()).toBe("ok:5");
  });

  it("源码入口（vitest 直接跑）仍能正常加载", () => {
    expect(listContentIds().length).toBe(5);
    expect(loadContent("bridge-01").ok).toBe(true);
  });
});
