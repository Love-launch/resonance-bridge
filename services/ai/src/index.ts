/**
 * @rb/ai —— AI 陪练服务。
 *
 * 默认 `AI_ENGINE=rule`：规则引擎，零费用、无外部依赖、输出可复现。
 * 付费档只有适配层与开关：`AI_ENGINE=hosted` 会明确报「未接入」，
 * 不内置模型客户端、不读取任何密钥、不发外部请求。
 */

import { HostedCompanion } from "./hosted.js";
import { RuleCompanion } from "./rule.js";
import { AI_ENGINES, DEFAULT_AI_ENGINE, type AiCompanion, type AiEngine } from "./types.js";

export * from "./types.js";
export { RuleCompanion } from "./rule.js";
export { HostedCompanion } from "./hosted.js";
export type { HostedCompanionOptions } from "./hosted.js";

/** 解析 `AI_ENGINE`：空值取默认；拼写错误直接报错，不静默降级。 */
export function resolveEngine(value: string | undefined): AiEngine {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return DEFAULT_AI_ENGINE;
  if ((AI_ENGINES as readonly string[]).includes(normalized)) return normalized as AiEngine;
  throw new Error(`AI_ENGINE 取值无效：${value}（可选：${AI_ENGINES.join(" / ")}）`);
}

/** 按引擎名构造陪练。默认走规则引擎。 */
export function createCompanion(engine: AiEngine = DEFAULT_AI_ENGINE): AiCompanion {
  switch (engine) {
    case "rule":
      return new RuleCompanion();
    case "hosted":
      return new HostedCompanion();
  }
}
