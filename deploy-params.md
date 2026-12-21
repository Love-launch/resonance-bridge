# 共鸣之桥 · 部署参数卡（只读核对）

- 核对对象：`https://github.com/Love-launch/resonance-bridge.git`
- 核对 commit：`311675eb08db2fb50855f585dbcb6ea35e8100b8`（= `origin/main` HEAD）
- 核对方式：**只读**读代码与配置；另在 `/tmp` 的仓库副本上执行了 install / build / 启动 / HTTP / WebSocket 冒烟，用于验证命令与运行行为。**未改本仓库、未部署、未注册任何平台、未开隧道、未配置密钥。**
- 实测环境：Node `v22.23.4`、pnpm `10.12.4`、Linux

结论一句话：**单进程 + 单端口即可跑通**（`node apps/server/dist/index.js` 同时给页面与 `/ws`），硬要求是 Node 22.12+、pnpm（不能用 npm）、`replicas=1`、平台必须透传 WebSocket Upgrade。

---

## 1. 仓库地址与分支

| 项 | 值 | 来源 |
| --- | --- | --- |
| 远端 | `https://github.com/Love-launch/resonance-bridge.git`（fetch/push 同址） | `git remote -v` |
| 远端默认分支 | `main`（`ref: refs/heads/main`） | `git ls-remote --symref origin HEAD` |
| 远端 HEAD commit | `311675eb08db2fb50855f585dbcb6ea35e8100b8` | 同上 |
| 核对时本地分支 | `trae/agent-00dc30048f63aa90`，与 `origin/main` 同一 commit，工作区干净 | `git branch -vv`、`git status` |
| 建议部署分支 | `main` | — |

## 2. Node 版本与包管理器

| 来源 | 声明 |
| --- | --- |
| `package.json` L9–11 | `engines.node: ">=22.6"` |
| `.nvmrc` / `.node-version` | **都不存在**（`ls -a` 已确认） |
| `.github/workflows/ci.yml` L94–97（各 job 同） | `actions/setup-node@v4` + `node-version: 22`（浮动 22.x） |
| `Dockerfile` L13、L20 | `node:22-slim`（浮动 22.x） |
| `package.json` L8 | `packageManager: "pnpm@10.12.4"` |
| `ci.yml` L91–93 | `pnpm/action-setup@v4` + `version: 10.12.4` |
| `pnpm-lock.yaml` L1 | `lockfileVersion: '9.0'` |

一致性结论：

- **Node 三处不冲突，但不精确**：`engines` 只有下限 `22.6`，CI 与 Docker 都是浮动 `22.x`，没有 `.nvmrc` 钉版本。
- **构建阶段实际需要 ≥ 22.12**：`vite@8.4.4` 与 `@vitejs/plugin-react@6.3.1` 的 engines 为 `^20.19.0 || >=22.12.0`（`npm view` 查得元数据）。`engines: >=22.6` 覆盖不到 22.6–22.11 的 `pnpm build`。
- **pnpm 一致**：`packageManager` 与 CI 都是 `10.12.4`，锁文件 `9.0`。
- **平台必须用 pnpm**：各包依赖用 `workspace:*`（如 `apps/server/package.json` L16–19），npm/yarn 装不上；`package.json` L33–37 还用 `pnpm.onlyBuiltDependencies: ["esbuild"]` 配置了 pnpm 10 的安装脚本白名单。
- 建议：Node **22.12+**（本卡在 `22.23.4` 实测通过）、pnpm **10.12.4**。

## 3. 安装 / 构建 / 启动命令（逐字，均在仓库根执行）

| 步骤 | 命令 | 来源 |
| --- | --- | --- |
| 启用 pnpm | `corepack enable` | `README.md` L42、`Dockerfile` L15 |
| 安装 | `pnpm install --frozen-lockfile` | `ci.yml` L98、`README.md` L43 |
| 构建 | `pnpm build`（= `pnpm -r build`） | 根 `package.json` L13、`ci.yml` L100 |
| 启动 | `node apps/server/dist/index.js` | `Dockerfile` L30 |
| 启动（等价） | `pnpm --filter @rb/server start` | `apps/server/package.json` L12、`scripts/dev.sh` L36 |

**必须先 build 再 start**：`start` 就是 `node dist/index.js`，不触发构建；`@rb/*` 各包的 `main`/`types` 全指向 `dist`（`packages/*/package.json`、`services/ai/package.json`）。`scripts/dev.sh` 的 `dev` 之所以能直接跑，是因为它先执行了 `pnpm build`（L27–28）。

从零到可访问的最小序列（实测通过）：

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm build
PORT=8787 RB_STATIC_DIR="$PWD/apps/web/dist" node apps/server/dist/index.js
# 访问 http://localhost:8787/ ；健康检查 /healthz ；WebSocket /ws
```

平台字段对应：Build Command `pnpm install --frozen-lockfile && pnpm build`；Start Command `node apps/server/dist/index.js`；Root Directory = 仓库根。

> 坑（已实测）：`pnpm --filter @rb/server start` 的 cwd 是 `apps/server`（启动日志 `> @rb/server@0.1.0 start /…/apps/server`）。此时 `RB_STATIC_DIR=apps/web/dist` 会被解析成 `apps/server/apps/web/dist`，`/` 返回 **404**。用 filter 启动时请给绝对路径（`$PWD/apps/web/dist`）。

## 4. 环境变量（代码实际读取的全部）

| 变量 | 默认 | 含义 | 必需性 | 来源 |
| --- | --- | --- | --- | --- |
| `PORT` | `8787` | HTTP + WebSocket 监听端口（未指定 host，绑全部网卡） | 平台注入 `$PORT` 时必须可读；否则默认 8787 | `apps/server/src/index.ts` L25 |
| `RB_DB` | 未设 = 内存 | SQLite 文件路径（`node:sqlite`） | 可选；要保留事件日志时必需 | `index.ts` L26、`apps/server/src/store.ts` L53 |
| `RB_STATIC_DIR` | 未设 = 不托管 | 前端构建产物目录；设了才由同进程同源托管页面 | **单端口平台必填** | `index.ts` L34、`apps/server/src/http.ts` L150 |
| `RB_ROOM_TTL_MS` | `1800000`（30 分钟） | 房间空闲存活时间 | 可选 | `index.ts` L27、`core.ts` L71 |
| `RB_SWEEP_MS` | `60000`（60 秒） | 空闲回收扫描间隔 | 可选 | `index.ts` L28 |
| `AI_ENGINE` | `rule` | 陪练引擎，可选 `rule` / `hosted` | 可选；**非法值进程启动即崩** | `index.ts` L31、`services/ai/src/index.ts` L19–24 |
| `VITE_WS_URL` | 未设 = 同源 `/ws` | 仅**构建期**注入（`import.meta.env`），前端连别处后端时用 | 同源托管不需要 | `apps/web/src/useRoom.ts` L23、`contentApi.ts` L19、`docs/deployment.md` L227 |
| `NODE_ENV` | `production`（仅镜像内） | 代码未读取（全仓 grep 只有 `Dockerfile` L22 设置） | 无影响 | grep `NODE_ENV` |

补充（均已核实）：

- 不读 `.env`：仓内无 dotenv，`process.env` 只出现在 `apps/server/src/index.ts` 与测试配置；配置只能来自平台环境变量。
- 不读取任何模型/云服务密钥（`index.ts` L12 注释；`services/ai/src/hosted.ts` 全文无客户端、无请求）。
- `AI_ENGINE=hosted`：进程能起，真人房正常，**AI 房被拒** `E_AI_UNAVAILABLE`（`core.ts` L270–273）；`HostedCompanion.choose()` 直接 throw，被 `runCompanion` 捕获后静默跳过（`core.ts` L537–540）。
- `AI_ENGINE` 拼错（如 `foo`）：启动时未捕获异常直接退出（实测 `Error: AI_ENGINE 取值无效：foo（可选：rule / hosted）`）。
- `PORT` 无校验：`Number(process.env.PORT ?? 8787)`，非数字会得到 `NaN`（未单独实测）。

## 5. 健康检查

| 项 | 值 | 来源 |
| --- | --- | --- |
| 路径 | **`/healthz`**，精确匹配 `request.url === "/healthz"` | `http.ts` L152 |
| 尾斜杠 / 带 query | `/healthz/`、`/healthz?x=1` → **404**（实测 `?x=1` = 404） | 同上 |
| 方法 | 不校验方法（GET/HEAD 均可） | 同上 |
| 状态码 | 200 | 实测 |
| Content-Type | `application/json` | `http.ts` L153 |
| Body | `{"ok":true,"rooms":<进程内房间数>}` | 实测：`{"ok":true,"rooms":0}`；`docs/protocol.md` L154 |

建议平台配置：HTTP GET `/healthz`，期望 200；启动宽限 ≥ 10 秒（镜像 HEALTHCHECK 的 `start-period` 也是 10s）。

## 6. WebSocket：必须支持

- **路径精确 `/ws`**：`new WebSocketServer({ server: http, path: "/ws", maxPayload: MAX_MESSAGE_BYTES * 2 })`（`http.ts` L186）。非 `/ws` 的升级请求被回 `400`（实测 `/wsx` → `Unexpected server response: 400`）。
- **同源要求**：前端默认连 `wss://<当前 host>/ws`（`useRoom.ts` L14–25），所以页面与 WS 必须同一源/同一端口；若分离部署，必须在**构建期**设 `VITE_WS_URL`（`useRoom.ts` L23、`docs/deployment.md` L184/227）。
- **Upgrade 透传**：平台/反代必须转发 `Upgrade` 与 `Connection` 头，且允许长连接（本项目无轮询降级）。
- 帧上限：业务层 8 KiB（`E_TOO_LARGE` + 1009 关闭），帧层 16 KiB（`protocol/src/constants.ts` L109、`http.ts` L186/L200–204）。
- 断线行为：客户端**不自动重连**，只把状态置 `closed` 并提示点顶栏「重新连接」（`useRoom.ts` L106–116、`App.tsx` L50–59、L136–138）。
- **平台不支持 WS 会发生什么**：HTML 与 `GET /content` 正常（页面能打开、能看到场景列表），但任何建房/加入都失败——连接被关，页面显示「与服务端的连接已断开」，`/healthz` 仍 200（健康检查发现不了这个问题）。上线后请务必手动开一局验证。

## 7. 持久磁盘

| 情形 | 数据在哪 | 重启丢什么 | 来源 |
| --- | --- | --- | --- |
| 不设 `RB_DB` | 进程内存 `MemoryStore`（`Map<roomId, StoredEvent[]>`） | 房间、事件日志、凭证、限流计数、幂等缓存**全部丢失** | `store.ts` L17–33、`index.ts` L30 |
| 设 `RB_DB=/data/rb.sqlite` | 单文件 SQLite，启动时 `CREATE TABLE IF NOT EXISTS events (...)`，只追加 | 房间与凭证仍丢（不从 DB 回放）；**已落盘事件保留** | `store.ts` L53–99、`core.ts` L628–638 |

- **权限要求**：`RB_DB` 所在**目录需可写**（SQLite 会在同目录建 journal/临时文件），进程用户对文件需读写。
- **静默降级风险**：打开 SQLite 失败（目录不存在、无权限、旧 Node 无 `node:sqlite`）时只打一条 `[store] 无法打开 SQLite…退回内存存储` 警告并继续服务（`store.ts` L101–104）。**部署后必须看启动日志**确认这一行是 `[server] 存储: SQLite /data/rb.sqlite`（实测日志格式）；否则你以为在落盘，其实没有。
- **单写者**：同一文件不允许两个进程同时写（`docs/deployment.md` §3）。
- 建议：挂持久卷（如 `/data`），设 `RB_DB=/data/rb.sqlite`；不挂卷就直接不设，接受"重启即清空"。

## 8. 单实例假设：有明确约束

代码里的事实：

- 房间注册表全是**进程内 Map**：`rooms`、`byCode`、`bindings`、`credentialIndex`（`core.ts` L110–113）。
- **房间码不是路由键**：`code → room` 只在创建它的进程内存在（`docs/deployment.md` §2）。
- `seq` 由持有房间的进程递增（`core.ts` L628–638：先写事件再改状态）。
- **广播在进程内**：`commit` / `pushViews` 直接遍历 `room.connections`（`core.ts` L493–518、L690–705）。
- **限流状态在内存**：滑动窗口 `Map<key, number[]>`（`rate.ts` L35–51）；N 个实例 = N 倍阈值。
- SQLite 单写者。

多实例会坏在哪：

1. A 在实例 1 建房，B 的 `room.join` 打到实例 2 → `E_NOT_FOUND`「房间不存在或已关闭」（不是重定向）。
2. 同一房间两个座位分散到两个实例 → 对方的事件发不过来，界面卡在旧投影。
3. 两个实例写同一 `RB_DB` 的同一房间 → `(room_id, seq)` 主键冲突或顺序错乱。
4. 限流被放大 N 倍，`docs/decisions/0004` 的校准结论失效。

平台要求：`replicas = 1`；关闭自动扩缩容；发布采用"先停旧进程再起新进程"，**不要**用允许短暂双活的滚动更新（`docs/deployment.md` §1、§7 L99–104）。目前**不支持**多实例（无共享房间目录、无跨实例广播、无集中 seq）。

## 9. 休眠 / 冷启动的影响

- **房间**：全丢。启动后 `GET /healthz` 的 `rooms` 从 0 开始（实测：DB 里已有事件、重启后 `{"ok":true,"rooms":0}`，**不从事件日志重建**）。
- **连接**：进程一死 socket 即断；前端 `status=closed`，需手动点「重新连接」。
- **凭证**：失效。实测把重启前拿到的 `rb_sess_…` 发 `session.resume` → `{"code":"E_UNAUTHENTICATED","message":"会话凭证无效"}`。
  （`docs/deployment.md` §4 写的是"重连后 `E_NOT_FOUND`"；实测更早命中"凭证索引已空"分支。对玩家的结果一样：回不到原局，需要重新建房/加入。）
- **事件日志**：只有设了 `RB_DB` 才保留（只追加、不删），可用于离线回放/审计。
- **空闲回收参数**：房间空闲 `RB_ROOM_TTL_MS`（默认 30 分钟）后被 `sweep()` 回收，扫描间隔 `RB_SWEEP_MS`（默认 60 秒）；回收时在线连接收到 `E_TIMEOUT`「房间长时间无活动，已回收」（`core.ts` L206–247、`index.ts` L37–41）。幂等回复缓存 10 分钟、单房间最多 256 条（`core.ts` L71–77）。
- 平台"休眠 / 缩容到 0"等价于一次进程重启：正在进行的所有对局（含 AI 陪练局）全部失效，玩家需重建房间。

## 10. Dockerfile：已就绪，无需补写

文件存在：`Dockerfile`（根，30 行；`.dockerignore` 配套 13 行）。

| 项 | 实际内容 | 来源 |
| --- | --- | --- |
| 基础镜像 | build 与 run 都是 `node:22-slim` | L13、L20 |
| 构建阶段 | `corepack enable` → `COPY . .` → `pnpm install --frozen-lockfile && pnpm build` | L13–18 |
| 运行阶段 | `COPY --from=build /app ./`（整仓 + `node_modules`，**含 devDependencies 与源码**） | L20–26 |
| 端口 | `ENV PORT=8787`、`EXPOSE 8787` | L22–23、L27 |
| 静态托管 | `ENV RB_STATIC_DIR=/app/apps/web/dist`（**已内置**，一个进程同时给页面与 `/ws`） | L24 |
| 健康检查 | `HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3` → `node -e "fetch('http://127.0.0.1:'+(PORT\|\|8787)+'/healthz')…"` | L28–29 |
| 启动 | `CMD ["node", "apps/server/dist/index.js"]` | L30 |
| 持久化 | 无 `VOLUME`、未设 `RB_DB` → 默认内存，重启即清空 | L11 注释、L22–24 |
| 运行用户 | 未设 `USER`，以 **root** 运行 | 全文 |
| CI 验证 | `docker:build` job 只 `build`、`push: false`、不带密钥；文档明确它不在 12 条必需检查内 | `ci.yml` L261–278、`docs/deployment.md` L255 |

使用与注意（均已按文件核实）：

- 构建/运行：`docker build -t resonance-bridge .` → `docker run --rm -p 8787:8787 resonance-bridge`（L4–5）。
- 镜像偏大是**有意**的：直接复用构建阶段的 `node_modules`（含 dev 依赖）与源码，避免路径问题（L25、`docs/deployment.md` L253–254）。
- 需要持久化时自行挂卷并加 `-e RB_DB=/data/rb.sqlite`；镜像默认不带。
- 平台若覆盖 `PORT`，`EXPOSE 8787` 只是声明，不影响监听。
- **本环境无 Docker，未实际构建镜像**；但其中的 `pnpm install --frozen-lockfile` + `pnpm build` + 启动命令已在 `/tmp` 副本上实测通过，与 CI `docker:build` 的路径一致。
- 因为 Dockerfile 已存在且可用，**没有补写替代版本**；若平台要求非 root 或需要 `.env`，需另行改动，本次不涉及。

---

## 附：平台部署最小清单

1. 仓库 `Love-launch/resonance-bridge`，分支 `main`，根目录 = 仓库根。
2. 运行时 Node **22.12+**（建议 22.23.x），包管理器 pnpm **10.12.4**（`corepack enable`）。
3. Build：`pnpm install --frozen-lockfile && pnpm build`。
4. Start：`node apps/server/dist/index.js`。
5. 环境变量：`PORT`（平台注入）、`RB_STATIC_DIR=<绝对路径>/apps/web/dist`、`AI_ENGINE=rule`，可选 `RB_DB=/data/rb.sqlite`、`RB_ROOM_TTL_MS`、`RB_SWEEP_MS`。
6. 健康检查：`GET /healthz` → 200 `{"ok":true,"rooms":N}`。
7. WebSocket：同源 `/ws`，必须透传 `Upgrade`、允许长连接。
8. 实例数 **1**，禁用自动扩缩容；发布先停旧再起新。
9. 部署后手动验证：打开首页（应看到场景列表）→ 建房 → 拿到 6 位房间码 → 另一浏览器加入 → 双方各见自己线索。

## 附：本地构建需要带上、不能只拷 dist 的文件

服务端**启动时**就会读 `docs/content-schema.json`（`packages/content/src/validate.ts` L17/L20，模块加载即 `readFileSync`）。实测把它移走后进程直接崩：

```
Error: ENOENT: no such file or directory, open '…/docs/content-schema.json'
    at readFileSync (…/packages/content/dist/validate.js:16:27)
```

所以自建镜像/打包时至少要保留：`docs/content-schema.json`、`packages/content/content/*.json`（`packages/content/src/index.ts` L16 的 `CONTENT_DIR` 指向 `packages/content/content/`）、以及各包 `dist`。本仓库 Dockerfile 用 `COPY --from=build /app ./` 整仓复制，已满足。

---

## 未核实 / 不要当结论

- Docker 镜像**未实际构建**（本环境 Docker 不可用）；仅静态读文件 + CI job 配置 + 等价命令实测。
- 各第三方平台的免费额度、是否支持 WebSocket、是否给持久卷：属平台文档，本仓库不涉及，需按平台自行确认。
- Node 22.6–22.11 上 `node:sqlite` 是否需要 `--experimental-sqlite`：本机 22.23.4 **无需 flag**（仅打 `ExperimentalWarning`），中间区间未验证。若平台给到过旧的 22.x，`RB_DB` 会静默退回内存（见 §7）。
- 文档与实现的一处小差异：`README.md` L19 提到"点邀请链接"，当前 `apps/web/src` 里没有邀请链接实现（grep `邀请|invite|share` 无结果），分享只能口头给 6 位房间码。
