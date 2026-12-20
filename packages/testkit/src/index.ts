/**
 * @rb/testkit —— 投影断言、泄漏扫描与回放对拍。
 *
 * 只给测试与 CI 用；不得进入任何生产构建产物（服务端只引用 engine/protocol）。
 */

export * from "./isolation.js";
export * from "./projection.js";
export * from "./fixtures.js";
export * from "./replay-check.js";
