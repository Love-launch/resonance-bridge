# 多阶段构建：产出「一个进程同时给页面与 /ws」的镜像。
#
# 运行：
#   docker build -t resonance-bridge .
#   docker run --rm -p 8787:8787 resonance-bridge
#   然后打开 http://localhost:8787/（页面由本进程托管，/ws 同源）
#
# 说明：
# - 不装 Docker 也能开发：本文件只用于固定托管路线，quick tunnel 路线不需要它；
# - 镜像内不落任何密钥；AI 陪练默认走本地规则引擎（零费用）；
# - 房间状态默认在内存（未设 RB_DB），重启即清空，符合单实例约束。

FROM node:22-slim AS build
WORKDIR /app
RUN corepack enable
# .dockerignore 已排除 node_modules / dist / .git，拷贝量很小
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build

FROM node:22-slim AS run
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8787 \
    RB_STATIC_DIR=/app/apps/web/dist
# 直接复用构建阶段的依赖与产物：镜像偏大，但改动最小、路径最不容易出错
COPY --from=build /app ./
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/server/dist/index.js"]
