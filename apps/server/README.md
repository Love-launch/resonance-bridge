# 权威服务端（apps/server）

本应用是整局的**权威方**：所有状态变更由服务端裁定，客户端只提交意图。

## 职责

- 房间生命周期：创建、加入、离开、超时回收（6 位房间码）
- 权威状态推进：收到动作 → 交给 `packages/engine` → 持久化事件 → 广播投影
- 按角色裁剪投影：**每个连接只收到自己的 `RoleView`**，对方线索不出服务端
- 会话凭证：签发与校验 `rb_sess_` 前缀的会话 token
- 持久化：单机 SQLite，事件日志为主，可重算任意时刻状态

## 边界

- 不渲染界面，不做静态资源托管（属于 `apps/web`）
- 不实现内容生产（属于 `packages/content`）
- AI 陪练逻辑不写在这里，见 `services/ai`；服务端只负责调度与权限裁剪
- 不把任何密钥下发到客户端产物

## 安全要点

- 服务端是**唯一**知道完整线索集合的地方；日志与错误信息也不得回显对方线索。
- 房间码不是凭证，不能仅凭房间码获取他人座位的数据。

## 状态

W2-3 在 W1-4 的最小闭环上补了**加固**：

| 能力 | 位置 |
| --- | --- |
| 与传输无关的核心 | `src/core.ts`：房间注册、凭证摘要、动作映射、事件追加、按角色投影广播、AI 陪练调度 |
| 传输层 | `src/http.ts`：`GET /healthz`、`GET /content`（场景目录，仅公开元数据）+ `WS /ws`；单帧体积上限 |
| 场景目录 | `src/catalog.ts`：从 `packages/content` 读公开元数据，线索与语句卡不出这个模块 |
| 入站审核 | `src/moderation.ts`：自由文本在 `reduce` 之前审核，命中回 `E_TEXT_REJECTED` 中性文案 |
| 凭证 | `src/session.ts`：`rb_sess_` + 32 字符，服务端只存 sha256 摘要 |
| 事件日志 | `src/store.ts`：默认内存；`RB_DB=path` 用 `node:sqlite` 落盘（失败自动退回内存并警告） |
| 限流 | `src/rate.ts`：滑动窗口，按「房间 + 座位」计数 |
| 启动 | `src/index.ts`：`PORT` / `RB_DB` / `RB_ROOM_TTL_MS` / `RB_SWEEP_MS` / `AI_ENGINE`，不读取任何模型密钥 |

| 加固项 | 默认值 | 行为 |
| --- | --- | --- |
| 房间空闲回收 | 30 分钟（`RB_ROOM_TTL_MS`） | 定时 `sweep()`（`RB_SWEEP_MS`，默认 60 秒）；回收后房间码与凭证失效，在线连接收到 `E_TIMEOUT` |
| 动作限流 | 30 次 / 10 秒 / 座位 | 超限 `E_RATE_LIMITED`；同一 `actionId` 的幂等重放走缓存，不消耗额度 |
| 发言限流 | 6 次 / 10 秒 / 座位 | 同上，比动作更紧；按整局 e2e 实测校准（ADR 0004） |
| 单帧体积 | 8 KiB（`MAX_MESSAGE_BYTES`） | 超过返回 `E_TOO_LARGE` 并以 1009 关闭；帧层 16 KiB 兜底 |

已实现：创建/加入房间、6 位房间码、就绪与开局、发言（语句卡 + 房间级自由文本）、指定段落、提交桥梁、复盘已读、
断线重连（`session.resume`）、`actionId` 幂等、`seq` 单调、双人投影隔离、
房间 TTL 回收、发言与动作限流、消息体积上限、`SqliteStore.count()`（按房间计数，落盘后可复核）、
场景目录接口、自由文本入站审核、AI 陪练占座（`AI_ENGINE=rule`）。

AI 陪练只吃投影：`withAi` 建房时 b 座由规则陪练占据，玩家每完成一次动作陪练最多出一手，
与玩家共用同一个发言限流器与入站审核；`AI_ENGINE=hosted` 时 AI 房间返回 `E_AI_UNAVAILABLE`，真人房不受影响。

尚未实现（后续工作包）：多实例共享存储与房间归属、观测指标导出。

**不变量**：任何一条下行消息都由 `RoleView` 渲染而来；对方的线索文本与 id 不会出现在
任一角色的消息里 —— 由 `apps/server/test/core.test.ts` 的全量消息扫描守住。
事件行数必须等于该房间最后一条事件的 `seq`，由 `apps/server/test/store.test.ts` 在真实落盘路径上断言。
