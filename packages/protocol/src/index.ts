/**
 * @rb/protocol —— 客户端与服务端之间唯一的契约层。
 *
 * 导出四类东西：常量（版本/错误码/标签）、规范化 JSON、双哈希、Zod schema 与类型。
 * 不含业务规则、不含 IO。
 */

export * from "./constants.js";
export * from "./cfj.js";
export * from "./sha256.js";
export * from "./hash.js";
export * from "./schema.js";
