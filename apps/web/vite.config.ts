import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: false,
    /**
     * 显式绑定 IPv4 回环。
     *
     * 只写 port 时 Vite 会绑到 `[::1]`，`http://127.0.0.1:5173` 直接拒连；
     * 隧道客户端（cloudflared / localtunnel / ssh -R）默认解析到 127.0.0.1，
     * 绑错地址会表现为隧道通了但回源 502。定死 IPv4 让两边一致。
     */
    host: "127.0.0.1",
    /**
     * 把 `/ws` 代理到权威服务端（默认 8787）。
     *
     * 这样客户端可以只用**同源**地址连 WebSocket：本地是 ws://localhost:5173/ws，
     * 经 cloudflared 之类的临时隧道暴露时自动变成 wss://<隧道域名>/ws，不需要额外配置。
     * 生产部署不走 Vite dev server，届时用 `VITE_WS_URL` 显式指定。
     */
    proxy: {
      "/ws": {
        target: "ws://localhost:8787",
        ws: true,
        changeOrigin: true,
      },
      /** 场景目录（只读公开元数据）：同源 `/content`，由这里转发给权威服务端。 */
      "/content": {
        target: "http://localhost:8787",
        changeOrigin: true,
      },
    },
  },
});
