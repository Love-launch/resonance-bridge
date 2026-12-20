import { defineConfig, devices } from "@playwright/test";

/**
 * 双浏览器端到端。
 *
 * 起两个真实进程：权威服务端（内存存储）+ Vite 开发服务器；
 * 每个浏览器上下文一条独立连接，模拟两名玩家。
 *
 * 浏览器：CI 里由 `pnpm exec playwright install --with-deps chromium` 装自带的 chromium，
 * 不需要设置 `PLAYWRIGHT_CHROMIUM_PATH`；本机只有系统 chromium 时才用它指定路径。
 */
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH;
const noSandbox = process.env.PLAYWRIGHT_NO_SANDBOX === "1";

const repoRoot = "../..";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  // CI 里留下 HTML 报告，配合失败时的 artifact 上传
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  forbidOnly: !!process.env.CI,
  use: {
    baseURL: "http://localhost:5173",
    trace: "retain-on-failure",
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      ...(noSandbox ? { args: ["--no-sandbox"] } : {}),
    },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "pnpm --filter @rb/server... build && node apps/server/dist/index.js",
      cwd: repoRoot,
      url: "http://localhost:8787/healthz",
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: "pnpm --filter @rb/web dev --port 5173 --strictPort",
      cwd: repoRoot,
      url: "http://localhost:5173",
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
