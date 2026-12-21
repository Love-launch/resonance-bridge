/**
 * 内容校验：以 `packages/content/schema/content-schema.json` 为唯一真源（Ajv 2020-12），
 * 再补四类 JSON Schema 表达不了的跨字段规则：
 *
 * 1. 线索 id 全局唯一；
 * 2. 每个段落**恰好**被一条线索约束（多一条或漏一条都不行）；
 * 3. 线索文本不得同时出现在两名角色手里（否则隔离形同虚设）；
 * 4. 每个角色至少有 `MIN_CROSS_ROLE_SEGMENTS` 段必须靠**对方**的线索才能确定，
 *    保证「必须开口问」是结构决定的，而不是文案自觉。
 */

import { Ajv2020 } from "ajv/dist/2020.js";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ContentDocument } from "./types.js";

/**
 * schema 随构建产物发布：`pnpm build` 会把它复制到 `dist/schema/`，
 * 这里用 `import.meta.url` 解析，**不依赖 CWD，也不依赖仓库 `docs/` 目录**
 * （线上镜像只带构建产物，`docs/` 经常不存在）。
 * 直接跑源码（vitest）时 dist 里还没有副本，回落到源码旁的 `schema/`。
 */
const schemaInDist = fileURLToPath(new URL("./schema/content-schema.json", import.meta.url));
const schemaInSource = fileURLToPath(new URL("../schema/content-schema.json", import.meta.url));

export const SCHEMA_PATH = existsSync(schemaInDist) ? schemaInDist : schemaInSource;

const ajv = new Ajv2020({ allErrors: true, strict: true });
const schema = JSON.parse(readFileSync(SCHEMA_PATH, "utf8")) as object;
const validateSchema = ajv.compile<ContentDocument>(schema);

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

/**
 * 每个角色至少有几段「必须靠对方线索才能确定」。
 *
 * 六段桥、两侧各三条线索时，这个值等于 3，也就是信息必须对半分：
 * 任何一方都无法靠自己手里的线索走到终点。
 */
export const MIN_CROSS_ROLE_SEGMENTS = 3;

export function validateDocument(document: unknown): ValidationResult {
  const errors: string[] = [];

  if (!validateSchema(document)) {
    for (const issue of validateSchema.errors ?? []) {
      errors.push(`${issue.instancePath || "(root)"} ${issue.message ?? "不符合 schema"}`);
    }
  }

  if (errors.length === 0) {
    errors.push(...crossFieldErrors(document as ContentDocument));
  }

  return { ok: errors.length === 0, errors };
}

function crossFieldErrors(document: ContentDocument): string[] {
  const errors: string[] = [];
  const seenIds = new Map<string, number>();
  const seenTexts = new Map<string, string>();
  const constrained = new Map<number, string>();
  const holder = new Map<number, "a" | "b">();

  for (const role of ["a", "b"] as const) {
    for (const clue of document.roles[role].clues) {
      const count = (seenIds.get(clue.id) ?? 0) + 1;
      seenIds.set(clue.id, count);
      if (count > 1) errors.push(`线索 id 重复：${clue.id}`);

      const other = seenTexts.get(clue.text);
      if (other && other !== role) {
        errors.push(`线索文本同时出现在两侧：${clue.text}`);
      }
      seenTexts.set(clue.text, role);

      if (!clue.constraint) continue;
      const segment = document.bridge.segments.find((item) => item.index === clue.constraint?.segment);
      if (!segment) {
        errors.push(`线索 ${clue.id} 指向不存在的段落 ${clue.constraint.segment}`);
        continue;
      }
      if (!segment.choices.includes(clue.constraint.choice)) {
        errors.push(`线索 ${clue.id} 的走法 ${clue.constraint.choice} 不在段落 ${segment.index} 的可选项内`);
      }
      const previous = constrained.get(clue.constraint.segment);
      if (previous) {
        errors.push(`段落 ${clue.constraint.segment} 被多条线索约束：${previous} 与 ${clue.id}`);
      }
      constrained.set(clue.constraint.segment, clue.id);
      holder.set(clue.constraint.segment, role);
    }
  }

  for (const segment of document.bridge.segments) {
    if (!constrained.has(segment.index)) errors.push(`段落 ${segment.index} 缺少线索约束`);
  }

  errors.push(...crossRoleErrors(document, holder));

  return errors;
}

/** 校验「必须靠对方线索」的段数下限，避免一方独揽全部信息。 */
function crossRoleErrors(document: ContentDocument, holder: Map<number, "a" | "b">): string[] {
  const errors: string[] = [];
  if (constrainedSegments(document) !== document.bridge.segments.length) return errors;

  for (const role of ["a", "b"] as const) {
    const needed = document.bridge.segments.filter((segment) => holder.get(segment.index) !== role).length;
    if (needed < MIN_CROSS_ROLE_SEGMENTS) {
      errors.push(
        `角色 ${role} 只有 ${needed} 段依赖对方线索，要求至少 ${MIN_CROSS_ROLE_SEGMENTS} 段` +
          `（场景 ${document.id}：信息必须对半分）`,
      );
    }
  }

  return errors;
}

/** 只数「恰好被一条线索覆盖」的段落；重复约束由上面的规则单独报错。 */
function constrainedSegments(document: ContentDocument): number {
  const indexes = new Set<number>();
  for (const role of ["a", "b"] as const) {
    for (const clue of document.roles[role].clues) {
      if (clue.constraint) indexes.add(clue.constraint.segment);
    }
  }
  return indexes.size;
}
