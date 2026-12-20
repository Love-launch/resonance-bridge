/**
 * @rb/protocol —— 客户端与服务端之间唯一的契约层。
 *
 * 阶段一（W1-0）只建立包骨架；W1-1 在此填充信封、动作、事件、错误码、
 * RoleView 与规范化 JSON / 双哈希。
 */

/** 协议版本，对应 docs/protocol.md 的信封字段 `v`。 */
export const PROTOCOL_VERSION = "0.1" as const;

/** 固定文案标签：AI 陪练标识，全角逗号，不可关闭。 */
export const LABEL_AI_SIMULATED = "AI 模拟，非真人" as const;
