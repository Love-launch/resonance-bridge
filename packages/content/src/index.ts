/**
 * 内容加载：读取 `packages/content/content/*.json`，校验后转成引擎侧结构。
 *
 * 本包不做 IO 之外的判断，也不参与判定 —— 判定一律在 `packages/engine`。
 */

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { toEngineContent, type ContentDocument, type EngineContentLike } from "./types.js";
import { validateDocument } from "./validate.js";

export * from "./types.js";
export { validateDocument, SCHEMA_PATH } from "./validate.js";
export type { ValidationResult } from "./validate.js";

export const CONTENT_DIR = fileURLToPath(new URL("../content/", import.meta.url));

export function listContentIds(dir: string = CONTENT_DIR): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => name.replace(/\.json$/, ""))
    .sort();
}

export interface LoadedContent {
  id: string;
  document: ContentDocument;
  content: EngineContentLike;
}

export type LoadResult = { ok: true; value: LoadedContent } | { ok: false; errors: string[] };

export function loadContent(id: string, dir: string = CONTENT_DIR): LoadResult {
  const path = `${dir}${id}.json`;
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return { ok: false, errors: [`找不到内容文件：${path}`] };
  }

  let document: ContentDocument;
  try {
    document = JSON.parse(raw) as ContentDocument;
  } catch (error) {
    return { ok: false, errors: [`JSON 解析失败：${(error as Error).message}`] };
  }

  const validation = validateDocument(document);
  if (!validation.ok) return { ok: false, errors: validation.errors };
  if (document.id !== id) {
    return { ok: false, errors: [`文件 id 与内容 id 不一致：${id} vs ${document.id}`] };
  }

  return { ok: true, value: { id, document, content: toEngineContent(document) } };
}

export function loadAllContent(dir: string = CONTENT_DIR): Array<{ id: string; result: LoadResult }> {
  return listContentIds(dir).map((id) => ({ id, result: loadContent(id, dir) }));
}
