/**
 * 规范化 JSON（CFJ, Canonical Form JSON）。
 *
 * 规则见 docs/protocol.md §7.1：
 * - 对象键按 Unicode 码点升序；
 * - 无多余空白；
 * - 数字用最短往返表示（交给 JSON.stringify）；
 * - `undefined` 字段在序列化前删除，数组中的 `undefined` 记为 `null`；
 * - 数组保序。
 *
 * 两侧实现必须一致，否则双哈希对不上。这里是唯一实现。
 */

/** 按 Unicode 码点比较，避免 UTF-16 代理对导致的顺序差异。 */
export function compareCodePoints(a: string, b: string): number {
  const left = Array.from(a);
  const right = Array.from(b);
  const len = Math.min(left.length, right.length);
  for (let i = 0; i < len; i += 1) {
    const l = left[i] ?? "";
    const r = right[i] ?? "";
    const lc = l.codePointAt(0) ?? 0;
    const rc = r.codePointAt(0) ?? 0;
    if (lc !== rc) return lc < rc ? -1 : 1;
  }
  return left.length - right.length;
}

/** 把任意可 JSON 化的值转成 CFJ 字符串。 */
export function canonicalJson(value: unknown): string {
  if (value === null) return "null";

  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "number": {
      if (!Number.isFinite(value)) {
        throw new TypeError("CFJ 不支持非有限数字");
      }
      // JSON.stringify 对数字使用最短往返表示，且 -0 输出 "0"
      return JSON.stringify(value);
    }
    case "string":
      return JSON.stringify(value);
    case "object": {
      if (Array.isArray(value)) {
        const items = value.map((item) => (item === undefined ? "null" : canonicalJson(item)));
        return `[${items.join(",")}]`;
      }
      const record = value as Record<string, unknown>;
      const keys = Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort(compareCodePoints);
      const parts = keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
      return `{${parts.join(",")}}`;
    }
    default:
      throw new TypeError(`CFJ 不支持的类型：${typeof value}`);
  }
}
