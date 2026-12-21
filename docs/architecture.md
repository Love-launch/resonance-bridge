# 架构基线 v1.3

> 状态：基线（Baseline）· 适用版本：0.1.x · 最后更新：2026-12
> 本文是公开架构基线，**不含**威胁模型的“已接受弱点清单”，**不含**任何成本或预算数据。
> 与本文冲突的实现视为缺陷；需要变更架构时走 `docs/decisions/` 的 ADR 流程。

---

## 1. 产品边界

《共鸣之桥 / Resonance Bridge》是一款**双人联机**沟通练习游戏：两名玩家各自持有一部分线索，
只能通过受限的沟通方式协作把桥搭过河。系统输出的是**关于沟通方式**的复盘，不评价人。

### 1.1 三条不可让渡的产品约束

| 编号 | 约束 | 含义 |
| --- | --- | --- |
| C-1 | **信息隔离在数据层** | 客户端根本拿不到对方线索，而不是“拿到了但不显示” |
| C-2 | **权威状态在服务端** | 任何判定与胜负都由服务端裁定，客户端只提交意图（计分已于 ADR 0007 移除） |
| C-3 | **AI 身份不可隐藏** | AI 陪练始终标注「AI 模拟，非真人」，且不可被关闭或伪装成真人 |

任何为了“演示方便”而放宽 C-1 的方案（例如在同一台设备上轮流操作）都属于**非产品路径**，
不得进入正式入口，也不随版本分发。

### 1.2 明确的非目标

- 不是心理咨询、诊断或评估工具；不做量表、不做人格判断、不宣称疗效。
- 不做公开匹配大厅与陌生人社交（阶段一只有房间码邀请）。
- 不做账号体系与付费；阶段一为匿名会话。
- 不做移动原生客户端；浏览器即客户端。

---

## 2. 系统形态

```
┌──────────────────────┐        WSS（JSON，Zod 校验）        ┌──────────────────────┐
│  apps/web            │  ───────────────────────────────▶  │  apps/server         │
│  React 19 + Vite     │  ◀───────────────────────────────  │  Node 22 + TS        │
│  只持有 RoleView     │        只下发该角色的投影            │  权威状态 + 房间      │
└──────────────────────┘                                    └──────────┬───────────┘
                                                                        │ 纯函数调用
                                                            ┌───────────▼───────────┐
                                                            │  packages/engine      │
                                                            │  状态机 + 判定 + 投影  │
                                                            └───────────┬───────────┘
                                                                        │ 读取
                                          ┌─────────────────────────────▼─────────────┐
                                          │ packages/content（场景 / 线索 / 语句卡）   │
                                          │ packages/protocol（schema 契约）           │
                                          └───────────────────────────────────────────┘

                            services/ai：只在服务端侧运行，输入同样是 RoleView
```

### 2.1 分层与依赖方向

依赖**单向**，禁止反向与跨层：

```
apps/web      → packages/protocol
apps/server   → packages/{protocol,engine,content}
services/ai   → packages/protocol
packages/engine → packages/protocol（只依赖类型）
packages/content → （无代码依赖，纯 JSON + schema）
packages/testkit → packages/{protocol,engine}（仅测试用）
```

`packages/engine` **不得**依赖 Node 内置模块、不得访问网络/文件/时钟/随机源（见 §4.1）。

### 2.2 语言与运行时

| 项 | 选择 | 理由 |
| --- | --- | --- |
| 语言 | TypeScript（strict） | 契约层需要编译期约束，且与 Zod schema 可互相推导 |
| 运行时 | Node 22 | 与团队既有环境一致；原生 `node:test` 可用 |
| 客户端构建 | Vite | 首屏体积可控，配置面小 |
| 校验 | Zod | schema 即文档，可在服务端边界一次性校验 |
| 存储 | 内存（默认）+ 可选 SQLite（`RB_DB`） | 无需外部 DB 服务；落盘时事件日志是一个文件，可整体搬运 |

---

## 3. 运行时拓扑与状态流

### 3.1 一次动作的完整路径

1. 客户端提交 `action`（意图），带 `actionId` 与本地 `seq`。
2. 服务端校验信封与权限（是否该房间该座位的持有者）。
3. 自由文本先过**入站审核**（§3.5）：命中即回中性错误，不产生事件、不消耗回合。
4. 服务端把 `(当前状态, action)` 交给 `packages/engine` 的纯函数，得到 `(新状态, events[])`。
5. 服务端**先写事件日志**（追加，事务内），再更新内存状态。
6. 服务端对每个角色分别计算 `RoleView`，只向该角色的连接广播。
7. 客户端按 `seq` 应用投影；发现缺口即请求补发（§6.4）。

这条路径保证：**状态可以从事件日志重算**，因此投影不需要单独存储，也不会与事件不一致。

### 3.2 房间生命周期

| 状态 | 进入条件 | 允许动作 |
| --- | --- | --- |
| `created` | 创建房间 | 加入、过期回收 |
| `ready` | 两位座位就绪 | 开始、离开 |
| `playing` | 开始后 | 提交动作、离开（记为放弃） |
| `settled` | 桥搭建完成或回合耗尽 | 查看复盘、离开 |
| `closed` | 空房或超时 | — |

房间码为 6 位，仅用于**定位房间**，不是凭证：持码者不能读取他人座位的私有投影。

### 3.3 会话与座位

- 加入房间时服务端签发会话凭证，形如 `rb_sess_` 前缀 + 随机串，**只在服务端与客户端内存中存在**，不落库明文。
- 座位与凭证绑定；一人一座；重连凭同一凭证恢复原座位。
- **一人一座是强制的**（W6-5）：同一凭证再次 `session.resume` 时，服务端先让该座位上的旧连接退出——
  旧连接收到 `E_CONFLICT` 并被以 4001 关闭，绑定同时摘除，旧连接之后任何动作都是 `E_UNAUTHENTICATED`。
  该错误带 `reason: "SESSION_EVICTED"`，与「序号领先」的 `reason: "RESUME_AHEAD"` 区分（W7-2，协议 §4.1），
  客户端据此给出不同提示：被顶号提示回到另一个标签页，序号领先提示重新加入。
  不驱逐会出现两条连接共享一座位的写权限（复制标签页、旧 socket 未断干净）。
- `session.resume` 的 `lastSeq` 用来判断本地投影是否可信：落后时由 `view.sync` 整份覆盖（§6.4），
  领先服务端时直接 `E_CONFLICT`，不建座位。
- 凭证泄露的处置：作废该凭证并让对应座位重新申领，事件日志保留痕迹。

### 3.4 回收与限流（W2-3 加固，W3-3 按整局数据校准）

| 项 | 默认值 | 行为 |
| --- | --- | --- |
| 房间空闲回收 | 30 分钟（`RB_ROOM_TTL_MS`） | 定时 `sweep()`（`RB_SWEEP_MS`，默认 60 秒）；回收后房间码与凭证都失效，在线连接收到 `E_TIMEOUT` |
| 动作限流 | 30 次 / 10 秒 / 座位 | 超限 `E_RATE_LIMITED`；同一 `actionId` 的幂等重放走缓存，不消耗额度 |
| 发言限流 | 6 次 / 10 秒 / 座位 | 同上，比动作更紧；一个场景共 8 张语句卡，6 次覆盖「三句线索 + 三次追问/复述」的连发峰值 |
| 单帧体积 | 8 KiB（`MAX_MESSAGE_BYTES`） | 超过返回 `E_TOO_LARGE` 并以 1009 关闭；帧层 16 KiB 是最后的兜底 |
| 入口限流 | 10 次 / 60 秒 / **连接**（W5-6） | 覆盖 `room.create` / `room.join` / `session.resume`：这三类没有房间可归属。超限 `E_RATE_LIMITED`；连接 id 每次重连都会变，挡不住跨连接刷量 |
| 内存回收 | 每次 `sweep()`（W5-6） | 清掉限流窗口外的空键；幂等回复缓存按 10 分钟 TTL 与单房间 256 条上限淘汰 |

回收只摘内存里的房间索引，**不删事件日志**（事件只追加，架构 §8.2）。
阈值是服务端实现参数，不进入协议契约；协议只保证错误码稳定。
阈值来自整局 e2e 的实测数据（整局 1.9 s、单侧发言峰值 6 次 / 252 ms、单侧动作 12 次），
依据与备选方案见 [decisions/0004-rate-limit-ttl-calibration.md](decisions/0004-rate-limit-ttl-calibration.md)。

### 3.5 混合沟通与入站审核（W4-2，D5=C）

| 项 | 规则 | 行为 |
| --- | --- | --- |
| 自由文本开关 | **房间级**，建房时确定（`room.create.freeText`），默认关闭 | 关闭时引擎拒绝文本发言（`E_TEXT_DISABLED`），界面只开放语句卡；开关状态通过投影 `freeTextEnabled` 如实下发 |
| 长度上限 | 48 个 Unicode 码点 | 超出由协议 schema 直接拒（`E_TEXT_TOO_LONG`），引擎侧二次校验同一码 |
| 入站审核 | 事件生成**之前**、服务端统一执行，两个座位**对称** | 命中回 `E_TEXT_REJECTED` + 固定中性文案；不产生事件、不消耗回合、不写日志 |

审核范围刻意收得很窄：站外联系方式（链接、邮箱、连续 7 位以上数字、社交账号关键词）、
明确的人身攻击（极少数无歧义词）、整段空白。**不做**语义或情绪判断 —— 规则越宽越容易误伤正常表达。
命中时不提示命中了哪一条规则、也不复述原文，避免被逐条试探边界。
自由文本默认关闭、开启需建房者显式选择，理由与备选方案见
[decisions/0005-hybrid-communication.md](decisions/0005-hybrid-communication.md)。

---

## 4. 确定性：本项目最重要的工程属性

### 4.1 纯函数内核

`packages/engine` 的签名固定为：

```ts
reduce(state: GameState, action: Action, ctx: ReduceCtx): ReduceResult
// ReduceCtx 携带调用方传入的 now（毫秒）与 rngSeed
```

规则：

- **不读时钟**：时间只能来自 `ctx.now`。
- **不取随机**：随机只能由 `ctx.rngSeed` 确定性派生。
- **不做 IO**：不读写文件、不发请求、不查数据库。
- **不改入参**：返回新对象，便于比较与快照。

这四条让“同一事件流 → 同一最终状态”成为可断言的性质，而不是口头承诺。

### 4.2 双哈希

每个事件携带两个哈希，用于回放一致性与投影完整性校验：

| 哈希 | 计算对象 | 用途 |
| --- | --- | --- |
| `eventHash` | 事件的规范化 JSON（键排序、无多余空白）+ 前一事件 `eventHash` | 形成链，任何篡改或丢失都会在链上暴露 |
| `viewHash` | 该角色 `RoleView` 的规范化 JSON | 客户端可校验投影未被中间层改写；回放对拍时用于定位分歧点 |

规范化规则（规范化 JSON，简称 CFJ）：键按 Unicode 码点升序；无尾随空白；数字用最短表示；
字符串按 UTF-8 编码参与哈希；数组保序。两侧实现必须一致，`packages/testkit` 提供共享实现与向量。

黄金向量分两份，各管一件事（W6-4）：

| 位置 | 比对对象 | 冻结的是什么 |
| --- | --- | --- |
| `packages/protocol/test/hash.test.ts` | 手写的一份完整投影 | CFJ 编码规则本身（键序、数字最短表示、UTF-8）——与投影字段无关 |
| `packages/engine/test/project.test.ts` | `projectRoleView()` 的**真实输出** | 投影形状与字段取值——投影任一字段漂移都会变红，且校对对象不是手写样例 |

两份合起来才等于「投影哈希可跨版本比对」：前者挡住编码漂移，后者挡住投影漂移。

客户端处理：`viewHash` 对不上时**丢弃这一份投影**，继续显示上一份通过校验的投影，整间房转只读，
并给出显式告警（`apps/web/src/roomState.ts`）。只有收到新的合法投影才恢复可操作——
既不会把被改过的内容渲染出去，也不会因为一次中间层故障让界面停在错误数据上。

### 4.3 回放

`pnpm sim` 从事件日志重建状态并与落库快照比对：不一致即失败，并输出首个分歧事件及其 `eventHash`。
回放不需要网络、数据库写入或时钟，因此可以在 CI 中作为确定性门禁。

---

## 5. 信息隔离与投影

### 5.1 投影是什么

`RoleView` 是“某个角色此刻应该看到的一切”的**完整**描述，由服务端从权威状态派生。
它包含：自己的线索、公开进度、双方已确认的语句、剩余回合、可执行动作集合。
它**不包含**：对方的私有线索、对方未公开的语句、任何用于服务端判定的隐藏字段。

### 5.2 隔离的三道闸

| 闸 | 位置 | 做法 |
| --- | --- | --- |
| 1. 结构 | `packages/protocol` | `RoleView` 是白名单 schema，未知字段被拒绝（Zod `.strict()`） |
| 2. 生成 | `apps/server` | 按角色调用投影函数，只序列化该角色的视图 |
| 3. 断言 | `packages/testkit` + CI | 深比较 + 字段白名单 + 泄漏关键词扫描；且必须有**负例**证明断言会红 |

第 3 道闸的负例是硬性要求：只证明“正常情况通过”的测试，等于没有测试。

### 5.3 禁止的做法

- 把完整状态下发给客户端再由前端裁剪。
- 用“界面上不显示”代替数据层隔离（已被原型阶段否决，见 [prototype/README.md](prototype/README.md)）。
- 在错误信息、日志或遥测中回显对方线索文本。

---

## 6. 协议分层

协议的唯一来源是 [docs/protocol.md](protocol.md)，本节省略字段细节，只说明分层意图。

| 层 | 内容 | 变化频率 |
| --- | --- | --- |
| 信封 | 版本、类型、id、时间、房间、序号 | 极低 |
| 动作 | 客户端意图（加入、发言、选定段落、提交） | 低 |
| 事件 | 服务端裁定结果（已加入、已发言、段落已定、已结算） | 低 |
| 投影 | `RoleView` 快照与增量 | 中 |
| 错误 | 稳定错误码 + 人类可读说明 | 低 |

### 6.1 版本策略

- 信封带 `v`，0.x 期不承诺向后兼容，但**变更必须显式改版本号**。
- 未知 `type` 一律返回 `E_UNSUPPORTED_TYPE`，不静默忽略（静默忽略会让状态漂移难以定位）。

### 6.2 幂等

动作带 `actionId`；服务端对同一 `actionId` 只应用一次，重放返回同一结果。
断线重连后的补发依赖这一点，否则会出现“同一句话发了两遍”。

### 6.3 顺序

服务端为每个房间维护单调 `seq`；投影按 `seq` 应用。客户端发现跳号即请求从 `seq+1` 补发，
不自行推算缺失事件。

### 6.4 重连

重连流程：凭证校验 → 判定座位 → 下发当前 `RoleView` 全量快照（含 `seq` 与 `viewHash`）→ 恢复增量流。
重连**不重放对方的动作**，只重放投影。

服务端侧（W6-5，`apps/server/src/core.ts` 的 `resume`）：

| 情况 | 处理 |
| --- | --- |
| `lastSeq < view.sync.seq` | 正常重连：缺口由整份投影覆盖，不补历史事件（协议 §6） |
| `lastSeq > view.sync.seq` | `E_CONFLICT`，不建立座位——这份本地投影不可能由本房间产出 |
| 同角色已有别的连接 | 旧连接收到 `E_CONFLICT` 并以 4001 关闭、绑定摘除，座位归新连接（§3.3 一人一座） |

边界（W7-3，测试见 `apps/server/test/hardening.test.ts`）：

- 领先判定是**严格大于**：`lastSeq === seq` 允许恢复，`lastSeq === seq + 1` 即拒。
- 被拒的 `resume` 是**只读**的：不追加事件、不推进 `seq`、不驱逐现有连接，凭证仍可再用。
  拒绝不是「回滚」，生产路径上不存在把房间状态退回某个序号的操作。
- `seq` 单调递增、事件日志只追加；客户端 `lastSeq` 用 `Math.max` 只增不减（`apps/web/src/roomState.ts`）。
  唯一的失效是房间空闲回收：房间码与凭证一起作废，只能重新建房。

客户端侧（W5-2）：连接建立后**先补发 `session.resume`**（凭证 + 已见最大 `seq`），再补发断线期间
攒下的动作——顺序反了那些动作会被判 `E_UNAUTHENTICATED`。重连入口常驻顶栏，断线后不必回入口页；
主动「离开房间」会清掉本地凭证，之后不再自动认领座位。e2e 见 `apps/web/e2e/reconnect.spec.ts`。

---

## 7. 内容与场景

- 内容以 JSON 形式存放在 `packages/content`，由 [content-schema.json](../packages/content/schema/content-schema.json) 校验。
- 每个场景必须声明 `simulated: true`、`schemaVersion`、`contentVersion`；缺失即校验失败。
- 线索按角色分片：`roles.a.clues` 与 `roles.b.clues` 不得有交集（CI 校验）。
- 线索可声明 `constraint{segment, choice}`：这是**结构性约束**，服务端据此推导唯一解。
  每个段落必须**恰好**被一条线索约束（多一条或漏一条都判内容不可用），
  因此「信息必须分在两人手里」是数据结构保证的，而不是靠文案自觉。
- 每个角色**至少 3 段**必须依赖对方的线索才能确定（`MIN_CROSS_ROLE_SEGMENTS`，CI 校验）。
  六段桥配两侧各三条线索时，这等于信息对半分：任何一方都无法靠自己走到终点。
- 线索可声明 `requiresEvidence`：要求玩家说明依据，避免“猜对即得分”。
- 首发五个场景（`bridge-01` … `bridge-05`）都满足上述全部结构约束，由 `pnpm schema:content` 与单测双重把关。
- 场景固定五段结构：开场 → 信息交换 → 约束收紧 → 搭建 → 复盘。
- 复盘文案只描述沟通方式（谁先给信息、哪里重复确认、哪句约束没说清），不评价人。
- 回合上限默认 12 次发言（`DEFAULT_TURNS`），内容可用 `turns` 覆盖；**只有发言消耗回合**，
  指定段落与提交不消耗。
- 计分**不在产品里**：分数不进投影、不进事件、不进复盘，`packages/engine` 不再提供 `computeScore`。
  公式与理由保留在 [decisions/0003-gameplay-params.md](decisions/0003-gameplay-params.md) 与
  [decisions/0007-scoring-not-shipped.md](decisions/0007-scoring-not-shipped.md)（W5-9 定案）。

内容变更的兼容规则：`contentVersion` 参与回放对齐。改变判定相关字段必须升版本，
只改错别字可升补丁号。

---

## 8. 存储

### 8.1 表

| 表 | 关键列 | 说明 |
| --- | --- | --- |
| `rooms` | `id`, `code`, `state`, `content_id`, `created_at`, `closed_at` | 房间元数据 |
| `seats` | `room_id`, `role`, `credential_hash`, `joined_at` | 座位与凭证摘要（存摘要不存明文） |
| `events` | `room_id`, `seq`, `type`, `payload`, `event_hash`, `prev_hash`, `created_at` | 追加写，永不更新 |
| `snapshots` | `room_id`, `seq`, `state`, `state_hash` | 可选加速，可由事件重算校验 |

### 8.2 原则

- **事件只追加**：不更新、不删除；纠错通过新事件表达。
- **快照可丢弃**：删掉快照必须能由事件重建，否则说明状态里混入了外部输入。
- **备份**：单机 SQLite 文件复制即可；备份产物不入仓库（见 `.gitignore`）。
- **计数契约**：`count(room_id)` 必须等于该房间最后一条事件的 `seq`。多实例之前用它做落盘断言
  （`apps/server/test/store.test.ts` 在真实临时文件上验证，关库重开后仍一致）。
- **归属**：事件日志跨进程存在，但**房间**（内存状态、房间码索引、凭证索引）属于创建它的进程。
  因此当前只支持单实例，边界见 [deployment.md](deployment.md)。

---

## 9. 客户端架构（apps/web）

| 关注点 | 做法 |
| --- | --- |
| 状态 | 只保存最近一次 `RoleView` + 增量缓冲；不保存“完整局” |
| 渲染 | 组件不直接访问 socket；经一层 `useRoom()` 暴露只读投影与动作发送 |
| 乐观更新 | 仅限纯展示反馈（如“发送中”），任何影响判定的展示都等投影确认 |
| 断线 | 显示明确状态，不静默重试到无限；「重新连接」入口常驻顶栏，重连先发 `session.resume` 找回座位 |
| 无障碍 | 见 §9.1：键盘可完成、焦点环常显、对比度达标、语义标签齐全 |

**禁止**：客户端计算最终分数、客户端推断对方线索、客户端决定胜负。

### 9.1 可访问性基线（W3-5）

| 项 | 做法 | 守住它的地方 |
| --- | --- | --- |
| 键盘可操作 | 所有动作都是原生 `<button>` / `<select>`，Tab 顺序即 DOM 顺序；入口与就绪可纯键盘完成 | `apps/web/e2e/accessibility.spec.ts` |
| 焦点可见 | `:focus-visible` 统一画 2px 焦点环（`--focus`），鼠标点击不留框 | 同上 + `apps/web/test/contrast.test.ts` |
| 对比度 | 正文与次要文字 ≥ 4.5:1，焦点环 ≥ 3:1；禁用态不透明度不低于 0.5 | `apps/web/test/contrast.test.ts`（直接读 CSS 变量算 WCAG 比值） |
| 语义标签 | `main` 地标、`h1/h2` 层级、列表带 `aria-label`、阶段徽标 `role=status` + `aria-live=polite`、就绪按钮 `aria-pressed` | `apps/web/e2e/accessibility.spec.ts` |
| 颜色不是唯一通道 | 桥梁段落的「待确认 / 已确认」用文字标注，不只靠边框颜色 | 同上 |

`apps/web/src/dev/hotseat/` 若存在，属于非产品路径：无信息隔离、不得用于联机、CI 不构建该入口。

---

## 10. AI 陪练（services/ai）

| 约束 | 实现要求 |
| --- | --- |
| 输入最小化 | 只接收 `RoleView`，与真人玩家完全同权 |
| 身份标识 | 每条输出附「AI 模拟，非真人」；界面不可关闭该标识 |
| 替换告知 | 真人匹配中不得静默替换为 AI；替换必须显式且双方可见 |
| 输出边界 | 不谈诊断、不做评估、不给“你是什么样的人”的结论 |
| 凭证 | 模型凭证只在服务端环境变量，绝不下发客户端 |

阶段一先做**离线回放式陪练**（按脚本发言，不接模型）：它能先把协议、投影、超时跑通，
且不引入外部依赖与不可复现的输出来源。

**入口（W4-3）**：建房时带 `room.create.withAi` 即可与规则陪练开局——b 座由陪练占据、入座即就绪，
真人不能再占该座；陪练在「玩家完成一次动作之后」出**一手**，与玩家共用同一个发言限流器与入站审核，
产出的事件照常落盘、照常投影。投影用 `peerStatus.ai` 标明对手身份，界面据此在顶栏、消息流与结算常驻标识。

引擎由 `AI_ENGINE` 选择，默认 `rule`（`services/ai` 的规则引擎：零费用、确定性、不做 IO）；
`hosted` 只有适配层与开关，调用即明确报「未接入」——不内置模型客户端、不读取任何密钥。
选择 `hosted` 时服务端会拒绝 AI 房间（`E_AI_UNAVAILABLE`），**不做静默降级**；真人房不受影响。
接入付费能力前必须先取得用户对费用与密钥的明确确认。

---

## 11. 可观测性

| 类别 | 内容 | 红线 |
| --- | --- | --- |
| 结构化日志 | 房间、座位、事件类型、`seq`、`eventHash` 前缀 | 不记录线索原文、不记录凭证、不记录自由文本全文 |
| 指标 | 活跃房间数、事件写入延迟、投影下发延迟、重连率 | 不做用户画像维度 |
| 追踪 | 一次动作一条链路（收到 → 裁决 → 写事件 → 广播） | 采样可调，字段白名单固定 |

错误上报只带错误码与堆栈，不带业务载荷。

传输层兜底（W5-4）：`server.handle` / `disconnect` 的异常在 `apps/server/src/http.ts` 收口，
记一条日志并只给当前连接回 `E_INTERNAL`，**不关闭连接、不影响其他房间**——
单条畸形动作不该演变成整进程故障。回归用例在 `apps/server/test/transport.test.ts`。

---

## 12. 测试策略

| 层 | 工具 | 必须覆盖 |
| --- | --- | --- |
| 单元 | Vitest | 引擎状态机、规范化 JSON 与哈希 |
| 契约 | Zod + 快照 + 文档对拍 | 动作/事件/投影的 schema 稳定性；`apps/server/test/contract.test.ts` 校验文档里的错误码表与阈值（48 字 / 8 KiB / 30 分钟 / 限流）与代码常量一致 |
| 隔离 | `packages/testkit` | 投影白名单、泄漏扫描、负例必红 |
| 集成 | 内存传输 | 房间生命周期、断线重连、幂等补发 |
| 端到端 | Playwright（阶段四已接入 CI 的 `e2e` job） | 双浏览器一局、场景选择、自由文本与审核、AI 陪练整局、可访问性、标识与声明（`compliance.spec.ts`）、**帧层 + 界面级信息隔离**（`isolation.spec.ts`：`addInitScript` 记录入站 WebSocket 帧，两侧帧原文与页面正文都不含对方线索）、断线重连（`reconnect.spec.ts`） |
| 回放 | `pnpm sim` | 事件流重算与快照一致 |

测试数据的硬规则：全部为构造值，不含真实对话；涉及玩家的名称一律使用 `玩家A`/`玩家B`。

---

## 13. CI 阶段

| 阶段 | 必过检查 | 说明 |
| --- | --- | --- |
| 一（已完成） | `hygiene`、`secrets` | 零依赖；路径红线、声明齐全、gitleaks |
| 二（已完成） | 以上 + `typecheck`、`test:engine`、`test:isolation` | 引入 workspace 后开启；`typecheck` 先构建再检查；W2-1 追加 `test:ai` |
| 三（已完成） | 以上 + `schema:content`、`protocol:contract`、`test:server`、`test:web`、`test:content`（W5-7） | 内容、协议、服务端与客户端测试都进入门禁；所有包的 `test` 脚本不再带 `--passWithNoTests`，空测试集直接判红 |
| 四（当前） | 以上 + `e2e`（双浏览器） | 端到端在 PR 与 `main` 的 push 上都跑，不允许 skip |

`secrets` 的扫描范围按事件区分：PR 扫 `base..HEAD`（只对本 PR 引入的提交负责），
`main` 的 push 扫全历史兜底。理由见 [decisions/0002-gitleaks-scope.md](decisions/0002-gitleaks-scope.md)。

### 13.1 `e2e` job 的两个现实约束

| 约束 | 做法 |
| --- | --- |
| 浏览器来源 | 由 `pnpm --filter @rb/web exec playwright install --with-deps chromium` 在 job 内安装，不用 runner 预装的 Chrome，也不设 `PLAYWRIGHT_CHROMIUM_PATH`（那是本机指向系统 chrome 的开关） |
| 双进程端口 | `webServer` 起两个真实进程：权威服务端（8787，内存存储）与 Vite（5173，`--strictPort`）。`reuseExistingServer` 仅在非 CI 下为真；CI 下端口被占即失败，避免悄悄复用旧进程造成假绿 |

`e2e` 是独立 job：耗时最长、失败原因单一，单独一条检查比塞进 `test:web` 更好定位。
它必须在 PR 与 `main` 上都跑，并作为 `main` 的必过检查；分支保护里的 required check 名称固定为 `e2e`。

本机复现（只用系统 chrome 时）：

```bash
PLAYWRIGHT_CHROMIUM_PATH=/opt/google/chrome/chrome PLAYWRIGHT_NO_SANDBOX=1 pnpm test:e2e
```

`strict_required_status_checks_policy`（要求分支最新）在阶段四稳定后再评估，
避免每个 PR 强制 rebase 造成的排队。

---

## 14. 发布与版本

- 语义化版本；0.x 期内破坏性变更允许，但必须升次版本号并在 CHANGELOG 说明。
- 协议版本（信封 `v`）与产品版本分离，各自演进。
- 部署环境：`staging` 与 `production` 两个 Environment；密钥只以 Environment secret 形式存在。
- **部署形态只有单实例**（一个服务端进程 + 一个 SQLite 文件）：房间归属在进程内存，
  房间码不是路由键，也不共享；多实例暂不支持，前置条件与运维红线见
  [deployment.md](deployment.md)。
- 回滚以“上一个可运行镜像 + 事件日志兼容”为准；不做反向数据迁移（事件只追加）。

---

## 15. 红线（架构层）

以下内容**永不**进入本仓库：

- `docs/internal/`、成本与预算文档、威胁模型的“已接受弱点清单”
- 任何真实密钥、凭证、`.env`（`.env.example` 例外）
- 真实对话记录与可识别个人的信息
- 热座/展示层隔离的实现代码
- 业务实现代码之外的“演示用”捷径入口（如隐藏的上帝视角开关）

---

## 16. 决策索引

| 编号 | 决策 | 文档 |
| --- | --- | --- |
| D5 | 沟通模式：双人联机 + 受限表达 | [decisions/0001-communication-mode.md](decisions/0001-communication-mode.md) |
| D5=C | 混合沟通：房间级自由文本开关 + 事件前入站审核 | [decisions/0005-hybrid-communication.md](decisions/0005-hybrid-communication.md) |
| D14 | 许可：MIT | [LICENSE](../LICENSE) |
| — | CI 的 gitleaks 扫描范围 | [decisions/0002-gitleaks-scope.md](decisions/0002-gitleaks-scope.md) |
| — | 玩法参数：回合上限 / 动作消耗 / 计分权重 | [decisions/0003-gameplay-params.md](decisions/0003-gameplay-params.md) |
| — | 限流与 TTL 阈值的整局校准 | [decisions/0004-rate-limit-ttl-calibration.md](decisions/0004-rate-limit-ttl-calibration.md) |
| — | AI 陪练入口与身份标识 | [decisions/0006-ai-partner-entry.md](decisions/0006-ai-partner-entry.md) |
| — | 计分不上线（删除 `computeScore`，取代 0003 的计分条目） | [decisions/0007-scoring-not-shipped.md](decisions/0007-scoring-not-shipped.md) |
| — | 文案与标识自查清单（非 ADR，随界面更新复核） | [compliance-checklist.md](compliance-checklist.md) |
| — | 新决策请复制 [decisions/0000-template.md](decisions/0000-template.md) | — |
