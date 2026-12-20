# @rb/engine — 舞台引擎（纯函数）

本包是整局的**唯一判定来源**：给它「当前状态 + 一个动作」，它返回「新状态 + 产生的事件」。
服务端用它推进权威状态，测试与回放用它验证确定性。

## 硬约束

- **禁止 IO**：不读写文件、不发网络请求、不访问数据库。
- **禁止读取时钟**：时间一律由调用方作为参数传入，保证同一事件流在任何时刻重放结果一致。
- **禁止随机**：需要随机性时由调用方传入种子，本包只做确定性派生。
- **不依赖框架**：不 import React、不 import Node 内置模块。

这三条不是风格偏好：它们让整局可以由事件日志重算，也让 `packages/testkit` 能对同一输入断言同一输出。

## 职责

- 房间与回合状态机（创建、加入、准备、沟通、结算）
- 桥梁搭建的判定与错误类型（段落错位、约束未满足等）
- 计分：**由事件日志重算**，不保存中间分数
- 阶段性投影：只输出该角色可见的 `RoleView`

## 边界

- 不做持久化，不决定何时落库（属于 `apps/server`）
- 不做内容生产（属于 `packages/content`）
- 不包含“单机演示/热座”路径，见 [docs/prototype/README.md](../../docs/prototype/README.md)

## 对外 API

```ts
createInitialState(roomId, content)        // 建局
joinSeat(state, role, now)                  // 入座（now 由调用方传入）
reduce(state, action, ctx)                  // ctx = { now, content }
projectRoleView(state, role, content, { seq, presence })  // 产出 RoleView（含 viewHash）
computeScore(state, content)                // 由状态重算分数
appendStoredEvent(log, event, action, ts)   // 追加事件并算链式哈希
replay(log, initialState, ctx)              // 重放 + 逐条校验哈希
```

## 事件语义（服务端需要知道的两点）

- `comm.spoken` 由引擎产出时 `from` 固定为 `"self"`；服务端广播给另一位玩家时改为 `"peer"`。
  事件里**不带**对方动作原文以外的任何信息。
- `room.seatChanged` 只带 `ready`；`online` 由服务端按连接状态补齐。

## 计分

五个维度都在 0~100，`total` 取五者均值后四舍五入。全部由状态（即事件流）重算，不存中间分数。

| 维度 | 计算 |
| --- | --- |
| `informationSharing` | 用「约束类」语句卡次数 ÷ 段落数 × 100 |
| `questioning` | 用「提问类」语句卡次数 ÷ 段落数 × 100 |
| `confirmation` | 用「复述类」语句卡次数 ÷ 段落数 × 100 |
| `constraintClarity` | 提交后与正确解一致的段落数 ÷ 段落数 × 100 |
| `pacing` | `100 - max(0, 发言次数 - 段落数) × 10`，下限 0 |

刻意**不**把「是否获胜」放进分数：赢不赢取决于信息是否说清，而不是反过来。

## 玩法参数（定案）

| 参数 | 值 | 说明 |
| --- | --- | --- |
| 回合上限 `turns` | 12（`DEFAULT_TURNS`，内容可覆盖） | 一局最多 12 次发言 |
| 发言消耗 | `comm.speak` 让 `turnsLeft` 减 1 | 惩罚加在「表达」上 |
| 指定 / 提交消耗 | 不消耗 | 不让玩家因为标记进度而输 |
| 计分权重 | 五个维度等权，`total` 取均值 | 不暗示某一维度更重要 |

回合耗尽即结算为 `failed` / `TURNS_EXHAUSTED`。定案理由与备选方案见
[ADR 0003](../../docs/decisions/0003-gameplay-params.md)。

## 状态

W1-2 已实现状态机、判定、投影、计分与回放，20+ 个单测覆盖：

- 生命周期（created → ready → playing → settled / closed）
- 回合耗尽、错段、未填满三种失败原因
- 投影隔离（对方线索文本与线索 id 均不出现在本方投影里）与 `viewHash` 可重算
- 回放确定性：同一事件流两次重放状态相同；篡改任一 payload 会被链式哈希定位
- 纯函数约束的静态扫描（禁 `node:`、禁 `Date.now`/`Math.random`、禁依赖 content）

