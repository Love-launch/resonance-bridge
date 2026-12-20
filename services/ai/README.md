# AI 陪练服务（services/ai）

当真人对手缺位时，由本服务提供一个**明确标注为 AI 的**陪练角色。

## 硬性要求

- **只吃 `RoleView`**：与真人角色完全相同的输入，不读取完整局状态，也看不到对方的私有线索。
- **标识强制**：界面上始终显示「AI 模拟，非真人」，不可关闭；不提供“隐藏 AI 身份”的选项。
- **不顶替真人**：真人匹配中不会在玩家不察觉的情况下把对手替换为 AI；替换必须显式发生并告知双方。
- **不做心理判断**：不输出诊断、测评结论或疗效相关表述；只做玩法内的对话与提示。

## 职责

- 陪练角色的发言生成（受限语句卡优先，自由文本受限字与审核约束）
- 与 `apps/server` 的调度对接：座位、回合、超时
- 生成内容的合规过滤：固定标签写法、「非真人」声明随每条消息附带

## 边界

- 不持有房间权威状态，不直接写库
- 不下发密钥到客户端；模型凭证只在服务端环境变量中
- 不收集超出玩法需要的对话内容

## 用法

```ts
import { createCompanion, resolveEngine } from "@rb/ai";

const engine = resolveEngine(process.env.AI_ENGINE); // 缺省 = "rule"
const companion = createCompanion(engine);
const reply = companion.choose(roleView); // RoleView → CompanionReply | null
// reply.move = { mode: "card", cardId } | { mode: "text", text }
// reply.label 永远是 "AI 模拟，非真人"
```

## 状态

W2-1 已实现：

- `AiCompanion` 接口：输入只有 `RoleView`，输出是与 `comm.speak` 对齐的发言意图 + 固定标签。
- `RuleCompanion`（默认，`AI_ENGINE=rule`）：确定性选卡 —— 先给「自己持有约束且该段未定」的约束卡，
  其次就最先未定的段落提问，六段都定了则复述确认；不读时钟、不取随机、不做 IO。
  已知局限：语句卡不进投影，所以在对方指定该段之前会重复同一句提示。
- `HostedCompanion`（`AI_ENGINE=hosted`）：**只有适配层**，调用即抛出「尚未接入」，
  本仓库不含模型客户端、不读取任何密钥、不发外部请求。

接入付费能力前必须先取得用户对费用与密钥的明确确认（团队铁律）。
