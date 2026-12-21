# 部署边界：单实例（v1）

> 状态：生效中 · 适用版本：0.1.x
> 本文只描述**当前实际支持的部署形态**：一个服务端进程 + 一个 SQLite 文件。
> 多实例不在本版本范围内，原因与前置条件见 §4、§5。

## 1. 支持的形态

```
浏览器 A ──┐
           ├─ WSS ──▶ apps/server（单进程，内存权威状态）
浏览器 B ──┘                │ 追加写
                            ▼
                     SQLite 单文件（RB_DB）
```

| 项 | 约束 |
| --- | --- |
| 服务端进程数 | **必须恰好 1 个**（`replicas = 1`，不允许滚动更新时短暂并存两个） |
| 存储 | 单个 SQLite 文件（`RB_DB`）；不设置则纯内存，事件不落盘 |
| 数据库服务 | 无（不依赖外部 DB） |
| 会话粘性 | 不需要——只有一个进程 |
| 端口 | `PORT`，默认 8787；`/healthz` 健康检查、`/content` 场景目录（公开元数据，允许跨源读取）、`/ws` WebSocket |

## 2. 房间归属

房间**属于创建它的那个进程**，而不是属于数据库：

| 状态 | 位置 | 生命周期 |
| --- | --- | --- |
| `Room`（权威状态、连接、限流计数、幂等缓存） | 进程内存 `Map<roomId, Room>` | 进程存活期间；TTL 回收或进程退出即消失 |
| `code → room` 索引 | 进程内存 `Map<code, Room>` | 同上 |
| `credentialHash → {roomId, role}` 索引 | 进程内存 | 同上 |
| 事件日志 | SQLite（或内存） | 只追加，**不随房间回收删除** |

由此得到两条硬性结论：

1. **房间码不是路由键**：它只在创建它的进程里有意义。请求打到另一个进程，结果是
   `E_NOT_FOUND`（「房间不存在或已关闭」），而不是自动重定向。
2. **凭证只在内存里有索引**：进程重启后，旧凭证无法恢复座位；服务端不会去事件日志里
   重建凭证索引（日志里只有凭证摘要，且没有反向索引的语义）。

## 3. 存储一致性约束

| 约束 | 含义 | 守住它的地方 |
| --- | --- | --- |
| 单一写者 | 同一时刻只有一个进程写这个 SQLite 文件 | 部署形态（§1）；多实例会直接破坏它 |
| 只追加 | `events` 不更新、不删除；纠错用新事件表达 | `apps/server/src/store.ts` |
| `(room_id, seq)` 唯一 | `seq` 由房间内单调分配，主键冲突即写失败 | `events` 表主键 |
| 计数契约 | `count(room_id)` 必须等于该房间最后一条事件的 `seq` | `apps/server/test/store.test.ts`（真实临时文件，关库重开后仍一致） |
| 哈希链 | `event_hash` 含前一条的 `prev_hash`，顺序被打乱即暴露 | `packages/protocol` 的规范化 JSON 与哈希 |
| 快照可丢弃 | 删除快照必须能由事件重建 | 架构 §8.2；`pnpm sim` 回放对拍 |

顺序上还有一条运行期约束：**先写事件、再更新内存状态**（架构 §3.1）。这保证
「落盘成功但广播失败」只会表现为客户端补发，不会表现为状态与日志分叉。

## 4. 重启与回收的语义

| 事件 | 房间码 | 凭证 | 事件日志 | 客户端表现 |
| --- | --- | --- | --- | --- |
| TTL 回收（空闲 30 分钟） | 失效 | 失效 | **保留** | 在线连接收到 `E_TIMEOUT` |
| 进程重启 | 失效 | 失效 | 保留（`RB_DB` 有值时） | 重连后 `E_NOT_FOUND`，需新建房间 |
| 进程崩溃 | 同上 | 同上 | 已落盘的事件保留 | 同上 |

因此**当前版本不承诺跨重启的房间连续性**。这是有意的取舍：事件日志仍然完整，
可以离线回放与审计，但「正在进行的对局」不跨进程存活。

## 5. 为什么暂不支持多实例

四个障碍，缺一不可解：

1. **房间归属没有共享目录**：`code → room` 只在内存里。多实例要么加共享目录（Redis 等，
   引入外部服务与成本），要么做一致性哈希 + 粘性路由（房间码无法表达实例位置）。
2. **`seq` 分配是进程内的**：`room.seq` 由持有房间的进程递增。两个进程同时写同一房间，
   会出现 `(room_id, seq)` 冲突或顺序错乱。
3. **广播是进程内的**：两个座位必须落在同一进程，否则一方的事件发不到另一方；需要跨实例
   pub/sub 才能拆开。
4. **限流状态在内存**：多实例会把额度成倍放大（N 个实例 = N × 限流阈值），
   与 ADR 0004 的校准结论直接冲突。

另外 SQLite 是**单写者**模型：两个进程写同一个文件会退化成锁竞争，事务语义也不再可控。
要做多实例，存储必须换成支持并发的数据库服务——这既是工程改动，也是一笔外部依赖与费用，
按团队规则（不自行产生费用）需要用户明确确认后才能推进。

## 6. 若要支持多实例，前置条件清单

| 编号 | 前置条件 | 现状 |
| --- | --- | --- |
| M-1 | `code → roomId` 的共享目录（含 TTL 与一致性） | 未做 |
| M-2 | 房间级粘性路由或「按房间分片」的网关 | 未做 |
| M-3 | 集中式 `seq` 分配（或按房间分片保证单写者） | 未做 |
| M-4 | 跨实例事件广播（发布/订阅，含补发与 `seq` 缺口处理） | 未做 |
| M-5 | 限流与幂等缓存下沉到共享存储 | 未做（阈值见 ADR 0004） |
| M-6 | 凭证索引持久化（否则重启即丢座位） | 未做 |
| M-7 | 多实例下的落盘计数断言（当前只在单文件上验证） | 未做 |

在这些条件满足之前，**部署多副本属于不支持的用法**，不保证正确性，也不在问题受理范围内。

## 7. 运维红线（单实例阶段）

- 不要开自动扩缩容，不要设置 `replicas > 1`。
- 发布时先停旧进程再起新进程；**不允许两个进程同时对外服务**（即使只是几秒）。
- 备份方式：复制 SQLite 文件（`.gitignore` 已排除 `*.sqlite`，备份产物不入仓库）。
- 升级前记录当前 `RB_DB` 路径；回滚以「旧版本 + 同一事件日志」为准，不做反向数据迁移。

## 8. 验证

| 断言 | 位置 |
| --- | --- |
| 事件行数 == 最后一条事件 `seq`；关库重开后仍读得到（真的落盘） | `apps/server/test/store.test.ts` |
| 落盘路径下服务端投影的 `seq` 与事件行数一致 | `apps/server/test/store.test.ts` |
| 房间码错误或房间已满时返回稳定错误码 | `apps/server/test/core.test.ts` |
| 凭凭证重连并拿到全量投影；无效凭证返回 `E_UNAUTHENTICATED` | `apps/server/test/core.test.ts` |
| 超过 TTL 后房间码与凭证都不再有效；有往来则续期 | `apps/server/test/hardening.test.ts` |

---

## 9. 本地启动与免费临时预览（只给步骤，不实际部署）

这一节是**预案**：给两名玩家临时试玩的路径。零费用、不申请账号、不绑定域名、不买服务器。
生产托管不在本版本范围内（见 §1、§5）。

### 9.1 本地一键启动

```bash
./scripts/dev.sh
```

脚本做三件事，按顺序：

1. 没有 `node_modules` 时先 `pnpm install --frozen-lockfile`（不改锁文件）；
2. `pnpm build` 构建共享包（`protocol` / `engine` / `content` / `testkit`）；
3. 起两个进程：权威服务端（`pnpm --filter @rb/server start`，默认 8787）与 Vite（`--port 5173 --strictPort`）。

打开 `http://localhost:5173` 即可。`Ctrl-C` 会把两个进程组一起收掉，不留端口占用。

可选环境变量：

| 变量 | 作用 |
| --- | --- |
| `PORT` | 服务端端口（默认 8787） |
| `RB_DB` | SQLite 文件路径；不设则纯内存，事件不落盘 |
| `AI_ENGINE` | 陪练引擎，默认 `rule`（本地规则，零费用）。设为 `hosted` 时 AI 房间会被拒（`E_AI_UNAVAILABLE`），真人房不受影响；本仓库不接模型、不读密钥 |

同一台机器上演示时，**用两个浏览器窗口**（或无痕窗口）各开一个玩家：
用同一浏览器标签页轮流操作会共享凭证，等同于热座，**不属于产品路径**（架构 §1.1 C-1）。

### 9.2 临时公网预览（cloudflared quick tunnel）

前提：§9.1 已经起好。客户端默认连**同源** `/ws`（`apps/web/vite.config.ts` 的代理转发到 8787），
所以**只需要暴露 5173 一个端口**，不用为 WebSocket 单开隧道；`https` 下自动升级为 `wss`。

1. 安装 cloudflared（免费、**无需账号**）：
   - macOS：`brew install cloudflared`
   - Debian/Ubuntu：从 Cloudflare 官方发布页取 `.deb` 安装
   - Windows：`winget install --id Cloudflare.cloudflared`
2. 起隧道：

   ```bash
   cloudflared tunnel --url http://localhost:5173
   ```

   输出里会有一行 `https://<随机子域>.trycloudflare.com`，把它发给另一名玩家。
3. 两人各自在自己的设备上打开该地址，用房间码邀请开局。
4. 结束：先 `Ctrl-C` 停 cloudflared，再 `Ctrl-C` 停 `scripts/dev.sh`。

限制与边界：

| 项 | 现状 |
| --- | --- |
| 域名 | 每次启动都会变，不能复用；不能绑定自有域名 |
| 可用性与带宽 | 由 Cloudflare 的免费策略决定，随时可能被限速或断开；超限就停，**不升级付费** |
| 数据 | 仍然是模拟演练内容；不要输入真实姓名、真实对话或任何个人信息 |
| 房间 | 单实例内存态；隧道断开不等于房间关闭，30 分钟无往来才回收（ADR 0004） |
| 账号 | 全程不注册 Cloudflare 账号、不创建命名隧道、不配置 Access |

### 9.3 两条路线的差异（本版本不选路线）

| 项 | 临时隧道（cloudflared quick tunnel） | 固定托管（容器 / Node 平台） |
| --- | --- | --- |
| 谁提供页面 | `vite` dev server（5173） | 服务端同源托管（`RB_STATIC_DIR`） |
| 需要 `pnpm build` | 不需要，dev 模式直接跑 | 需要（构建 `apps/web/dist`） |
| 需要静态托管 | **不需要**：Vite 已经提供页面并代理 `/ws` | **需要**：单端口平台要求同进程同时给页面与 `/ws` |
| WebSocket 地址 | 同源 `/ws`，`https` 自动 `wss` | 同源 `/ws`；若前端与服务端分离部署，则构建时用 `VITE_WS_URL` |
| 代码改动 | **零** | Dockerfile + `RB_STATIC_DIR` + 单实例约束 |
| 地址 | 每次启动都变 | 平台分配，固定（免费实例的限制需自行核实） |
| 适用 | 一两人的临时试玩 | 需要把地址长期给外部玩家 |

### 9.4 同源托管开关：`RB_STATIC_DIR`

服务端默认**不托管静态文件**（除 `/healthz`、`/content` 外一律 404 JSON），行为与之前完全一致。
设了 `RB_STATIC_DIR` 才由同一个进程托管前端构建产物，适合「只有一个端口」的托管平台：

```bash
pnpm build
RB_STATIC_DIR=apps/web/dist PORT=8787 node apps/server/dist/index.js
```

规则（`apps/server/src/http.ts`，测试见 `apps/server/test/static.test.ts`）：

| 请求 | 行为 |
| --- | --- |
| `/healthz`、`/content`、`/ws` | 永远优先，不受静态目录影响（静态目录里放同名文件也不顶用） |
| `/`、`/room/ABC123` 等无扩展名路径 | 返回 `index.html`（前端路由回落） |
| `/assets/app-<hash>.js` | 正常返回，`cache-control: public, max-age=31536000, immutable` |
| `/assets/missing.js`（有扩展名但不存在） | 404 JSON，**不会**拿 HTML 冒充资源 |
| `..` 等越界路径 | 不接管，走 404 JSON |
| `HEAD` | 只回头，不读文件 |
| 未设置 `RB_STATIC_DIR` | 与改动前完全一致：除两个接口外一律 404 JSON |

自检：

```bash
curl -fsS http://localhost:8787/healthz            # {"ok":true,...}
curl -fsS http://localhost:8787/ | head -1         # <!doctype html>...
curl -fsS -o /dev/null -w "%{http_code}\n" http://localhost:8787/assets/不存在.js   # 404
```

> 仍然**不做**任何部署：本节的命令只用于本地验证托管形态，云主机、账号与流水线都不在本版本范围内。

### 9.5 分离部署时的注意点

如果改为把 `apps/web` 的构建产物放到静态托管（没有 Vite 代理，也不用 `RB_STATIC_DIR`），
同源 `/ws` 不会存在，必须显式指定后端地址：

```bash
VITE_WS_URL=wss://<你的后端域名>/ws pnpm --filter @rb/web build
```

场景目录会按同一个源自动走 `https://<你的后端域名>/content`（`wss://` 映射为 `https://`），
不需要第二份配置；该接口允许跨源读取，且只返回公开元数据。


### 9.6 容器镜像（只构建，不推送）

仓库根有 `Dockerfile`（多阶段）与 `.dockerignore`：最终镜像里跑 `node apps/server/dist/index.js`，
并默认 `RB_STATIC_DIR=/app/apps/web/dist`，即**一个进程同时给页面与 `/ws`**。

本地构建与起容器（可选，仅用于验证托管形态）：

```bash
docker build -t resonance-bridge .
docker run --rm -p 8787:8787 resonance-bridge
curl -fsS http://localhost:8787/healthz      # {"ok":true,...}
```

CI 里加了 `docker:build` job（`docker/build-push-action`，`push: false`）：
**只验证镜像能构建**，不登录 registry、不推送、不使用任何密钥；公开仓的 Actions 免费额度足够。

约束与提醒：

- 镜像默认**不会**带上 `RB_DB`，房间在内存里，重启即清空（与 §2 单实例约束一致）；
- 镜像复用构建阶段的 `node_modules`（含 dev 依赖），体积偏大但路径最稳；要压体积再单独做
  `pnpm deploy --prod`，不在本版本范围；
- 目前 `docker:build` **不在** `main-protection` 的 12 个必需检查里（ruleset 仍是 12 条 context）。
  要不要把它加进必过项，由仓库 owner 决定；加之前它失败不会阻塞合并。

### 9.7 构建产物自包含（2026-12-21 线上事故修复）

Render 部署曾直接退出：

```text
Error: ENOENT: no such file or directory, open '/app/docs/content-schema.json'
    at file:///app/packages/content/dist/validate.js:16:27
```

原因：`packages/content` 在**模块加载时**读取 `../../../docs/content-schema.json`，而线上只带构建产物、
没有仓库 `docs/` 目录；`content/*.json` 也是按源码目录相对路径读取，属于同一类隐患。

现在的约定：

| 资产 | 唯一真源 | 构建时 | 运行时解析 |
| --- | --- | --- | --- |
| 内容 schema | `packages/content/schema/content-schema.json` | `pnpm build` 复制到 `dist/schema/` | `import.meta.url` → `dist/schema/…` |
| 五个场景 | `packages/content/content/*.json` | 复制到 `dist/content/` | `import.meta.url` → `dist/content/` |

- 运行时**不读** `docs/`，也**不依赖**进程工作目录（CWD 可以是任意目录）；
- 直接跑源码（vitest）时 dist 里还没有副本，会自动回落到源码旁的 `schema/` 与 `content/`；
- 防回归：`packages/content/test/assets.test.ts`（dist 内路径 + 仓库外 CWD 加载五个场景）、
  `apps/server/test/startup.test.ts`（从 `/tmp` 启动 `apps/server/dist/index.js`，只允许读构建产物，`/healthz` 必须 ok）。

自检（无需 docs）：

```bash
mv docs /tmp/docs-hidden          # 模拟线上镜像
cd /tmp && RB_STATIC_DIR=<repo>/apps/web/dist PORT=8787 node <repo>/apps/server/dist/index.js
curl -fsS http://localhost:8787/healthz   # {"ok":true,...}
```
