/**
 * @rb/ai —— AI 陪练服务。
 *
 * 默认 `AI_ENGINE=rule`：规则引擎，零费用、无外部依赖。
 * 付费档只保留适配层与开关，不配置任何密钥。
 */

export type AiEngine = "rule" | "hosted";

/** 默认引擎：规则。任何部署都不需要额外凭证。 */
export const DEFAULT_AI_ENGINE: AiEngine = "rule";
