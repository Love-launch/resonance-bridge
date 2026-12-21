/**
 * 内容文档的结构类型（对应 schema/content-schema.json）。
 *
 * 这里手写一份类型而不是从 JSON Schema 生成：类型只服务编译期，
 * 运行期校验以 schema/content-schema.json 为唯一真源（见 validate.ts）。
 */

export type Dimension =
  | "information-sharing"
  | "questioning"
  | "constraint-clarity"
  | "confirmation"
  | "pacing";

export interface ContentConstraint {
  segment: number;
  choice: string;
}

export interface ContentClue {
  id: string;
  text: string;
  requiresEvidence?: boolean;
  constraint?: ContentConstraint;
  tags?: string[];
}

export interface ContentStatementCard {
  id: string;
  kind: "question" | "constraint" | "ack";
  text: string;
  segments?: number[];
}

export interface ContentRole {
  roleLabel: string;
  clues: ContentClue[];
}

export interface ContentDocument {
  schemaVersion: "2020-12";
  contentVersion: string;
  id: string;
  title: string;
  simulated: true;
  audience: "general-adult";
  meta: {
    language: "zh-CN";
    estimatedMinutes: number;
    /** 场景主题标签，显示在场景选择界面上。 */
    theme: string;
    difficulty: "入门" | "进阶" | "挑战";
    /** 一句话简介；不得包含任何线索答案。 */
    summary: string;
    turns?: number;
    notice: string;
    tags?: string[];
  };
  roles: { a: ContentRole; b: ContentRole };
  statementCards: ContentStatementCard[];
  bridge: {
    segmentCount: number;
    segments: Array<{ index: number; choices: string[] }>;
  };
  debrief: {
    prompt: string;
    observations: Array<{ dimension: Dimension; text: string }>;
  };
}

/**
 * 引擎侧的**结构性视图**。
 *
 * 与 `@rb/engine` 的 `EngineContent` 结构一致，但本包不 import engine，
 * 保持 `content` 不依赖实现包；两者是否兼容由 testkit 的集成测试守住。
 */
export interface EngineContentLike {
  id: string;
  title: string;
  contentVersion: string;
  simulatedNotice: string;
  turns?: number;
  roles: Record<"a" | "b", { roleLabel: string; clues: ContentClue[] }>;
  statementCards: ContentStatementCard[];
  bridge: { segmentCount: number; segments: Array<{ index: number; choices: string[] }> };
  debrief: { prompt: string; observations: Array<{ dimension: Dimension; text: string }> };
}

export function toEngineContent(document: ContentDocument): EngineContentLike {
  return {
    id: document.id,
    title: document.title,
    contentVersion: document.contentVersion,
    simulatedNotice: document.meta.notice,
    ...(typeof document.meta.turns === "number" ? { turns: document.meta.turns } : {}),
    roles: {
      a: { roleLabel: document.roles.a.roleLabel, clues: document.roles.a.clues },
      b: { roleLabel: document.roles.b.roleLabel, clues: document.roles.b.clues },
    },
    statementCards: document.statementCards,
    bridge: document.bridge,
    debrief: document.debrief,
  };
}
