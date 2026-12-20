/**
 * 内容校验：以 docs/content-schema.json 为唯一真源（Ajv 2020-12），
 * 再补三类 JSON Schema 表达不了的跨字段规则：
 *
 * 1. 线索 id 全局唯一；
 * 2. 每个段落**恰好**被一条线索约束（多一条或漏一条都不行）；
 * 3. 线索文本不得同时出现在两名角色手里（否则隔离形同虚设）。
 */

import { Ajv2020 } from "ajv/dist/2020.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ContentDocument } from "./types.js";

export const SCHEMA_PATH = fileURLToPath(new URL("../../../docs/content-schema.json", import.meta.url));

const ajv = new Ajv2020({ allErrors: true, strict: true });
const schema = JSON.parse(readFileSync(SCHEMA_PATH, "utf8")) as object;
const validateSchema = ajv.compile<ContentDocument>(schema);

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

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
    }
  }

  for (const segment of document.bridge.segments) {
    if (!constrained.has(segment.index)) errors.push(`段落 ${segment.index} 缺少线索约束`);
  }

  return errors;
}
