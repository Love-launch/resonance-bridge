import { defineConfig } from "vitest/config";

/**
 * 单测只跑 `test/`：`e2e/` 是 Playwright 的用例，由 `pnpm test:e2e` 单独驱动。
 * 不分开的话 `vitest run` 会把 Playwright 的 `test()` 当成本地用例执行而报错。
 */
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
  },
});
