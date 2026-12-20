/**
 * @rb/testkit —— 投影断言、泄漏扫描与回放对拍。
 *
 * 仅测试与 CI 使用，不得进入任何生产构建产物。
 * 阶段一（W1-0）只建立包骨架；W1-3 填充断言、扫描与负例夹具。
 */

/** 包的自我标识。 */
export const TESTKIT_PACKAGE = "@rb/testkit" as const;
