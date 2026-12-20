/** 审核规则本身：只挡站外联系方式、明确人身攻击与全空白。 */

import { describe, expect, it } from "vitest";
import { moderateText } from "../src/moderation.js";

describe("moderateText", () => {
  it("正常表达放行", () => {
    for (const text of ["第二段要能弯", "我这边第一段是石料", "先把条件对一遍，好吗？", "第4段用钢？"]) {
      expect(moderateText(text).ok, text).toBe(true);
    }
  });

  it("挡住站外联系方式", () => {
    for (const text of [
      "看 https://example.com",
      "www.example.com 上面有",
      "发我邮箱 a@b.cn",
      "手机号 13800138000",
      "加我微信 abc12345",
      "telegram: someone",
    ]) {
      expect(moderateText(text).ok, text).toBe(false);
    }
  });

  it("挡住明确的人身攻击，但不误伤自述", () => {
    expect(moderateText("你是不是傻逼").ok).toBe(false);
    expect(moderateText("去死吧").ok).toBe(false);
    // 「笨」「慢」这类自述不该被拦
    expect(moderateText("我反应有点慢").ok).toBe(true);
  });

  it("整段空白被拒；零宽字符不能用来绕过", () => {
    expect(moderateText("   ").ok).toBe(false);
    expect(moderateText("\u200b\u200b").ok).toBe(false);
    expect(moderateText("\u200bhttps://example.com").ok).toBe(false);
  });
});
