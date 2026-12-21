/**
 * 构建时把「运行期要读的资产」复制进 dist：
 *
 * - `schema/content-schema.json` → `dist/schema/`（校验用，唯一真源在包内）
 * - `content/*.json`            → `dist/content/`（五个场景）
 *
 * 为什么必须在构建期复制：线上镜像/构建产物里通常**没有仓库 `docs/` 目录**，
 * 也不能假设进程的工作目录就是仓库根。运行时统一用 `import.meta.url`
 * 解析到 dist 内的副本（见 `src/validate.ts`、`src/index.ts`）。
 */

import { cpSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url)); // packages/content/
const dist = join(root, "dist");

mkdirSync(join(dist, "schema"), { recursive: true });
cpSync(join(root, "schema", "content-schema.json"), join(dist, "schema", "content-schema.json"));
cpSync(join(root, "content"), join(dist, "content"), { recursive: true });

console.log("[content] 已复制 schema 与内容包到 dist/");
