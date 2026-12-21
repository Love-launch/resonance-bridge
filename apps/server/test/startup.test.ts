/**
 * 防回归：构建产物必须能在「没有仓库 docs/、工作目录也不是仓库根」的环境里启动。
 *
 * 线上事故：`packages/content/dist/validate.js` 用相对仓库根的路径读
 * `docs/content-schema.json`，镜像里没有 docs 就 `ENOENT`，进程 exit 1。
 * 这个用例从 `/tmp` 起真实的 `apps/server/dist/index.js`，只允许它读构建产物。
 */

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SERVER_ENTRY = fileURLToPath(new URL("../dist/index.js", import.meta.url));

/** 拿一个空闲端口，避免与本地 dev 服务冲突。 */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

describe("从仓库外目录启动构建产物", () => {
  it("不读 docs/，/healthz 返回 ok", async () => {
    const port = await freePort();
    const cwd = mkdtempSync(join(tmpdir(), "rb-start-"));
    const child = spawn(process.execPath, [SERVER_ENTRY], {
      cwd,
      env: { ...process.env, PORT: String(port), RB_DB: "" },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => (stderr += chunk));

    try {
      const health = await waitForHealthz(port, child, () => stderr);
      expect(health.ok).toBe(true);
      expect(stderr).not.toContain("docs/content-schema.json");
    } finally {
      child.kill("SIGTERM");
      rmSync(cwd, { recursive: true, force: true });
    }
  }, 30_000);
});

async function waitForHealthz(
  port: number,
  child: ReturnType<typeof spawn>,
  stderr: () => string,
): Promise<{ ok: boolean }> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`服务提前退出（code=${child.exitCode}）：${stderr().slice(0, 800)}`);
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (response.ok) return (await response.json()) as { ok: boolean };
    } catch {
      // 还没起来，继续等
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`等待 /healthz 超时；stderr=${stderr().slice(0, 800)}`);
}
