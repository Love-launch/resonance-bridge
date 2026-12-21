# 协议 v0.1（P0-1）

> 状态：基线 · 适用版本：信封 `v = "0.1"` · 唯一契约来源
> 实现必须以此文为准；本文与实现不一致时以本文为准，并按 ADR 流程修正。
> 文档中的所有 token 均为**格式示例**，不是真实值。

本文给出四张表：**信封**、**客户端动作**、**服务端事件**、**错误码**，外加投影结构与双哈希定义。

---

## 1. 信封

所有消息共用同一信封。传输为 WebSocket 上的 JSON 文本帧，一帧一条消息。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `v` | string | 是 | 协议版本，当前固定 `"0.1"` |
| `type` | string | 是 | 消息类型，见 §2 / §3 |
| `id` | string | 是 | 消息 ULID（26 字符，字典序即时间序） |
| `ts` | number | 是 | 发送方毫秒时间戳；服务端消息用服务端时钟 |
| `roomId` | string | 视类型 | 房间标识；`room.create` 之外的动作必填 |
| `seq` | number | 视类型 | 服务端事件序号，从 1 单调递增；客户端动作可不填 |
| `payload` | object | 是 | 各类型自定义，按 schema 校验（`strict`，未知字段拒绝） |

约束：

- 未知 `type` → `E_UNSUPPORTED_TYPE`，不得静默忽略。
- `payload` 出现未知字段 → `E_SCHEMA`，不做“宽容解析”。
- 服务端消息的 `ts` 一律取服务端时钟，客户端不得覆盖。

---

## 2. 客户端 → 服务端（动作）

| `type` | 用途 | `payload` 要点 | 幂等键 | 允许阶段 |
| --- | --- | --- | --- | --- |
| `room.create` | 创建房间 | `contentId`、`displayName`、`freeText?`（房间级开关，默认 `false`）、`withAi?`（与规则陪练开局） | `actionId` | 任意 |
| `room.join` | 加入房间 | `code`（6 位）、`displayName` | `actionId` | `created/ready` |
| `room.leave` | 离开座位 | — | `actionId` | `created/ready/playing` |
| `room.ready` | 座位就绪 | `ready: boolean` | `actionId` | `created/ready` |
| `room.start` | 开始一局 | — | `actionId` | `ready`（需两座就绪） |
| `session.resume` | 断线重连 | `credential`（`rb_sess_` 前缀）、`lastSeq` | — | `playing` |
| `comm.speak` | 受限发言 | `mode`（`"card"` \| `"text"`）；**`card` 只带 `cardId`，`text` 只带 `text`，两者互斥** | `actionId` | `playing` |
| `bridge.assign` | 指定某段走法 | `segment`（1..6）、`choice` | `actionId` | `playing` |
| `bridge.submit` | 提交桥梁 | `segments[6]`；每项 `choice` 必须属于该段 `choices` | `actionId` | `playing` |
| `debrief.ack` | 标记复盘已读 | — | `actionId` | `settled` |

通用规则：

- **取值合法**：`bridge.submit` 的每一项 `choice` 必须落在该段 `segment.choices` 内，
  未知段落 → `E_NOT_FOUND`，非法走法 → `E_SCHEMA`；非法值不会被当成「选错了」拿去结算。
- **幂等**：同一 `actionId` 只应用一次，重复提交返回同一结果事件，不重复写日志。
- **权限**：动作必须来自该房间对应座位的凭证持有者，否则 `E_FORBIDDEN`。
- **阶段**：不在允许阶段 → `E_PHASE`。
- **限长**：自由文本 ≤ 48 字（按 Unicode 码点计），超出 → `E_TEXT_TOO_LONG`。
- **开关**：自由文本是**房间级**开关（`room.create.freeText`），默认关闭；关闭时文本发言 → `E_TEXT_DISABLED`。
- **模式互斥**：`card` 模式携带 `text`、或 `text` 模式携带 `cardId`，一律按 `E_SCHEMA` 拒绝。
  服务端审核的判据是「动作里**有没有文本**」而不是 `mode`，引擎在卡模式也只写卡片文案——
  三层各挡一次，避免「用卡模式夹带文本绕过审核」的旁路。
- **审核**：自由文本在**事件生成之前**过入站审核（两侧同一套规则），命中 → `E_TEXT_REJECTED` 与固定中性文案；
  不产生事件、不消耗回合、不写日志。响应不说明命中哪条规则，也不复述原文。
- **体积**：单帧 ≤ 8 KiB（`MAX_MESSAGE_BYTES`），超出 → `E_TOO_LARGE` 并关闭连接（1009）。
- **频率**：服务端按「房间 + 座位」限流，超限 → `E_RATE_LIMITED`；同一 `actionId` 的幂等重放不计入额度。
  `room.create` / `room.join` / `session.resume` 没有房间可归属，改按**连接**限流（10 次 / 60 秒）。
  具体阈值是实现参数，见 [architecture.md](architecture.md) §3.4。
- **陪练**：`room.create.withAi` 让 b 座由规则陪练占据——入座即就绪、不发票证，真人尝试加入返回 `E_ROOM_FULL`；
  陪练在玩家每次动作之后最多出一手，与玩家共用同一套限流与入站审核。`AI_ENGINE=hosted` 时建房返回 `E_AI_UNAVAILABLE`。

---

## 3. 服务端 → 客户端（事件）

| `type` | 用途 | `payload` 要点 | 触发 |
| --- | --- | --- | --- |
| `room.created` | 房间已建 | `code`、`roomId`、`credential` | `room.create` |
| `room.joined` | 已入座 | `role`、`seatCount`、`credential` | `room.join` |
| `room.seatChanged` | 座位变化 | `seats[{role, ready, online}]` | `room.*` |
| `room.started` | 开局 | `contentVersion`、`dealPreview`（仅公开信息） | `room.start` |
| `comm.spoken` | 发言已生效 | `from`（`"self"` \| `"peer"`）、`mode`、`cardId?`、`text?`（仅 `text` 模式）、`turn` | `comm.speak` |
| `bridge.assigned` | 段落已定 | `segment`、`status`（`"pending"` \| `"confirmed"`） | `bridge.assign` |
| `bridge.settled` | 桥梁已结算 | `outcome`（`"built"` \| `"failed"`）、`reasonCode` | `bridge.submit` / 回合耗尽 |
| `debrief.ready` | 复盘可用 | `debrief`（沟通方式维度的观察，不含评价人） | 结算后 |
| `view.sync` | 投影全量 | `view: RoleView`（`seq` 与 `viewHash` 在投影内） | 首连 / 重连 |
| `view.patch` | 投影更新 | `view: RoleView`（整份投影，客户端直接替换） | 每次状态变更 |
| `error` | 出错 | `code`、`message`、`actionId?` | 任意 |

`bridge.settled.reasonCode` 只有四个取值：`ALL_SEGMENTS_MATCH`、`SEGMENT_MISMATCH`、
`TURNS_EXHAUSTED`、`INCOMPLETE_BRIDGE`。

规则：

- **只下发投影**：事件中的任何字段都不得包含对方私有线索或隐藏判定字段。
- **顺序**：同一房间内 `seq` 严格单调；客户端发现跳号按 §6 请求补发。
- **不重放对方动作**：重连只补投影，不补对方原始动作流。
- **整份投影**：`view.sync` 与 `view.patch` 都下发完整 `RoleView`，客户端一律整份替换。
  投影体积在阶段一是可接受的；将来若需字段级增量，必须升协议版本（信封 `v`）并保留整份兜底。
- **`seq` 与 `viewHash` 在投影内**：不再在事件 `payload` 顶层重复，避免两处不一致。
- **`from` 按接收者改写**：引擎产出 `comm.spoken` 时 `from` 为 `"self"`，服务端发给另一位玩家时改为 `"peer"`。
- **`comm.spoken` 的 `text` 仅限 `text` 模式**：卡模式的事件携带 `text` 会被 schema 拒（防御纵深，
  与动作侧的互斥规则对称）；引擎本就只写卡片文案，这一层挡的是将来某次改动或中间层拼接。
- **`debrief.ack` 不改变权威状态**：它只是「已读」标记，因此不落事件、不参与回放。

---

## 4. 错误码

| 码 | HTTP 类比 | 含义 | 客户端建议处理 |
| --- | --- | --- | --- |
| `E_SCHEMA` | 400 | 信封或 payload 不符合 schema | 修实现，不重试 |
| `E_UNSUPPORTED_TYPE` | 400 | 未知 `type` | 提示版本不匹配 |
| `E_VERSION` | 400 | 协议版本不兼容 | 提示刷新客户端 |
| `E_UNAUTHENTICATED` | 401 | 无凭证或凭证无效 | 重新加入房间 |
| `E_FORBIDDEN` | 403 | 凭证与该座位不匹配 | 停止重试，提示换座 |
| `E_NOT_FOUND` | 404 | 房间不存在或已关闭 | 回到入口 |
| `E_ROOM_FULL` | 409 | 两座已满 | 提示无法加入 |
| `E_PHASE` | 409 | 当前阶段不允许该动作 | 按最新投影修正 UI |
| `E_CONFLICT` | 409 | 同一 `actionId` 被复用于**不同载荷**；或 `session.resume` 冲突（本地 `lastSeq` 领先服务端、座位已在别处恢复）。这三种情况用 `payload.reason` 区分，见 §4.1 | 按 `reason` 处置：`ACTION_ID_REUSED` 换新 `actionId` 重发；`RESUME_AHEAD` 重新加入房间；`SESSION_EVICTED` 不要重连 |
| `E_TEXT_TOO_LONG` | 422 | 自由文本超长 | 截断后重提 |
| `E_TEXT_DISABLED` | 409 | 房间未开启自由文本 | 改用语句卡，或下一局建房时打开开关 |
| `E_TEXT_REJECTED` | 422 | 内容未通过入站审核（固定中性文案） | 换一种说法再试 |
| `E_TOO_LARGE` | 413 | 单帧消息超过体积上限 | 拆小消息，不要重试同一帧 |
| `E_CONTENT_UNAVAILABLE` | 422 | 指定内容不存在或校验失败 | 换内容或联系维护者 |
| `E_AI_UNAVAILABLE` | 503 | 陪练引擎未接入（`AI_ENGINE=hosted`） | 改用真人房间 |
| `E_RATE_LIMITED` | 429 | 发言频率超限 | 退避后重试 |
| `E_TIMEOUT` | 408 | 回合或房间超时 | 提示已结束 |
| `E_INTERNAL` | 500 | 服务端内部错误 | 重试一次，仍失败则报告 |

错误码是**稳定契约**：新增码只能追加，不复用旧码含义。

### 4.1 `E_CONFLICT` 的 `reason`

同一个错误码对应三种完全不同的处置，客户端不该按文案猜，服务端必须带上 `payload.reason`：

| `reason` | 触发条件 | 客户端处置 |
| --- | --- | --- |
| `ACTION_ID_REUSED` | 幂等缓存命中，但同一个 `actionId` 的载荷指纹不同 | 换一个新的 `actionId` 重发 |
| `RESUME_AHEAD` | `session.resume` 的 `lastSeq` **大于**房间当前 `seq`，该投影不可能由本房间产出 | 不建座位；回到入口用房间码重新加入 |
| `SESSION_EVICTED` | 同角色座位已被新的 `session.resume` 接管 | 这条连接随后被以 4001 关闭；**不要重连**，回到另一个标签页继续 |

`reason` 是可选的：旧服务端不带该字段时，客户端回落展示 `payload.message`。

每个码都有一条真实产生路径（W5-5 校准）：

- `E_VERSION`：`parseClientMessage` 先比 `v`，不匹配直接返回，不会被 schema 的 literal 校验混成 `E_SCHEMA`。
- `E_TEXT_TOO_LONG`：schema 的超长 issue 自带该码，49 字起即返回它，而不是 `E_SCHEMA`。
- `E_CONFLICT`：幂等缓存命中但载荷指纹不同（同一个 `actionId` 换了内容），回冲突而非吐出旧结果。

### 4.1 HTTP 端点

除 WebSocket 外，服务端只暴露两个**只读** HTTP 端点：

| 方法与路径 | 用途 | 响应 |
| --- | --- | --- |
| `GET /healthz` | 健康检查 | `{ "ok": true, "rooms": <房间数> }` |
| `GET /content` | 场景目录（公开元数据） | `{ "items": ContentSummary[] }` |

`ContentSummary` 只含 `id`、`title`、`theme`、`difficulty`（`"入门"` \| `"进阶"` \| `"挑战"`）、`summary`、`turns`、`estimatedMinutes`、`simulated`（恒为 `true`）八个字段。

- 目录面向**尚未入座**的玩家：不含线索、语句卡、正确答案，也不含任何房间信息。
- 允许跨源读取（`access-control-allow-origin: *`）：这里没有任何隐私数据，静态托管的前端需要它才能列出场景。
- 入座之后的一切状态仍只走 WebSocket 投影，`/content` 不接受写入。

---

## 5. 投影 RoleView

`RoleView` 是服务端对“该角色此刻可见信息”的完整描述。schema 使用 `strict`，未列字段一律拒绝。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `role` | `"a"` \| `"b"` | 本方角色 |
| `scene` | object | 当前场景：`id`（建房时的 `contentId`）与 `title`；只含公开元数据，不含线索 |
| `freeTextEnabled` | boolean | 本房间是否开启自由文本；关闭时界面只开放语句卡 |
| `phase` | string | 见架构 §3.2 |
| `turn` | number | 当前回合 |
| `turnsLeft` | number | 剩余回合 |
| `myClues` | array | **仅本方**线索，字段：`id`、`text`、`requiresEvidence`、可选 `constraint{segment, choice}` |
| `publicSegments` | array | 六段公开进度：`index`、`choice`（未指定为 `null`）、`status`（`"pending"` \| `"confirmed"`）、`choices`（该段可选走法） |
| `peerStatus` | object | `online`、`ready`、`ai`（该座位是否由 AI 陪练占据）；**不含**对方线索 |
| `actions` | array | 当前可执行动作白名单 |
| `statementCards` | array | 可用语句卡：`id`、`kind`（`question` \| `constraint` \| `ack`）、`text`、可选 `segments` |
| `labels` | object | 固定文案：`aiSimulated`（`"AI 模拟，非真人"`）与 `simulatedNotice` |
| `seq` | number | 对应事件序号 |
| `viewHash` | string | 该投影规范化 JSON 的 SHA-256 |

`labels.aiSimulated` 存在即代表界面必须展示该标识；客户端**不得**提供隐藏开关。
`peerStatus.ai` 为 `true` 时，顶栏、消息流与结算都必须常驻该标识（架构 §1.1 C-3、§10）。

`publicSegments[].choices` 是段落的可选走法，属于**公开信息**（玩家本就要讨论每段用哪种材料）：
线索只说明「哪个才是对的」，因此它仍只出现在本方 `myClues` 里，不会随 `choices` 泄漏。

实现位置：`packages/protocol`（Zod schema + CFJ + 双哈希），本表与实现必须同步；
`viewHash` 由服务端在产出投影时计算，客户端收到后重算校验。

---

## 6. 重连与补发

1. 客户端发 `session.resume`，带 `credential` 与 `lastSeq`。
2. 服务端校验凭证 → 定位座位 → 返回 `view.sync`（全量投影，含 `seq` 与 `viewHash`）。
3. 若客户端本地 `lastSeq` 与 `view.sync.seq` 不一致，直接以服务端投影覆盖本地，不做合并。
4. 若服务端判定的座位与凭证不符 → `E_FORBIDDEN`，要求重新加入。
5. `lastSeq` **落后**是正常重连：缺口由整份 `view.sync` 覆盖，不补历史事件。
   `lastSeq` **领先** `view.sync.seq` 说明这份本地投影不可能由本房间产出（另一个实例或被改过）→
   `E_CONFLICT`（`reason: "RESUME_AHEAD"`），不建立座位，客户端回到入口重新加入。
6. 一人一座：同一凭证再次 `session.resume` 时，该座位上的旧连接先收到 `E_CONFLICT`
   （`reason: "SESSION_EVICTED"`）并被服务端关闭（WebSocket close code 4001），座位归新连接。

### 6.1 序号边界（W7-3）

- 领先判定是**严格大于**：`lastSeq === room.seq` 属于正常重连（客户端上报「已见最大序号」，
  等于当前序号是最常见的情况）；`lastSeq === room.seq + 1` 即判领先。
- 被拒的 `session.resume` 是**只读**的：不追加事件、不推进房间 `seq`、不驱逐座位上的现有连接，
  凭证仍然有效——带正确的 `lastSeq` 再来即可。
- `lastSeq` 必须是**非负整数**（schema 约束），负数按 `E_SCHEMA` 拒绝，不会进入领先判定。
- **没有事件回滚**：事件日志只追加，房间 `seq` 单调递增，服务端不提供「退回某个序号」的接口。
  客户端 `lastSeq` 也只增不减（`Math.max`）。唯一的「倒退」是房间空闲被回收：
  此时房间码与凭证一起失效，只能重新建房。

不提供“从任意 `seq` 拉历史事件”的接口：客户端不需要对方动作历史，提供它只会扩大信息面。

---

## 7. 双哈希

### 7.1 规范化 JSON（CFJ）

- 对象键按 Unicode 码点升序排列；不保留无意义空白；换行无关。
- 数字使用最短往返表示；字符串按 UTF-8 参与哈希。
- 数组保序；`null` 保留；`undefined` 字段在序列化前删除。

### 7.2 事件哈希 `eventHash`

```
eventHash = SHA256( CFJ(event 去掉 eventHash 字段) + prevHash )
```

- `prevHash` 为同房间上一条事件的 `eventHash`；首条事件的 `prevHash` 为 64 个 `0`。
- 用途：链式完整性；缺事件、换顺序、改字段都会在链上暴露。

### 7.3 投影哈希 `viewHash`

```
viewHash = SHA256( CFJ(RoleView 去掉 viewHash 字段) )
```

- 用途：客户端校验投影未被中间层改写；回放对拍时定位首个分歧。

### 7.4 示例（格式示意，非真实值）

```json
{
  "v": "0.1",
  "type": "session.resume",
  "id": "01JBR1DGE00000000000000000",
  "ts": 1766000000000,
  "roomId": "rb_room_example",
  "payload": {
    "credential": "rb_sess_xxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    "lastSeq": 12
  }
}
```

`rb_sess_` 之后的部分是占位串，实际值由服务端生成，长度 ≥ 32，且**不写入**任何日志或文档。

---

## 8. 版本与变更

| 变更 | 是否需要升 `v` | 说明 |
| --- | --- | --- |
| 新增可选字段 | 否 | 但客户端必须能忽略未知字段（schema `strict` 仅用于 payload 校验侧） |
| 新增 `type` | 否 | 旧客户端会收到 `E_UNSUPPORTED_TYPE` 而非崩溃 |
| 字段语义变化 / 删除字段 | 是 | 必须升版本并在 CHANGELOG 说明 |
| 错误码语义变化 | 是 | 错误码视为契约 |

0.x 期不承诺跨版本兼容，但**同一版本内的行为必须稳定**：同输入同输出，便于回放对拍。

### 8.1 0.1 期内的追加（不升 `v`）

按本文 §8 的分类，以下都是**新增可选字段 / 新增 `type` / 新增错误码**，属于同版本内的追加：

| 追加项 | 引入 | 说明 |
| --- | --- | --- |
| `room.create.freeText` | W4-2 | 房间级自由文本开关，默认关闭 |
| `room.create.withAi` | W4-3 | 与规则陪练开局 |
| `RoleView.scene` | W4-1 | 当前场景的 `id` 与 `title`（公开元数据） |
| `RoleView.freeTextEnabled` | W4-2 | 房间是否开启自由文本 |
| `RoleView.peerStatus.ai` | W4-3 | 对方座位是否为 AI 陪练 |
| `E_TEXT_DISABLED` / `E_TEXT_REJECTED` | W4-2 | 未开启自由文本 / 入站审核拦截（固定中性文案） |
| `E_AI_UNAVAILABLE` | W4-3 | 陪练引擎未接入 |
| `GET /content` | W4-1 | 场景目录（HTTP，只读公开元数据） |

决策依据见 [decisions/0005](decisions/0005-hybrid-communication.md) 与 [decisions/0006](decisions/0006-ai-partner-entry.md)。
