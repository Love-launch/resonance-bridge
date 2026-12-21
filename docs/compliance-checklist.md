# 文案与标识自查清单（W4-4）

> 适用范围：公开仓库与产品界面的**文案、标识、免责声明**。
> 本文只列公开可核对项；不含成本、威胁模型等不公开内容。
> 每次改动界面文案或协议标签时，请按本表逐项过一遍。

## 1. SIMULATED（模拟推演）标注

| 位置 | 要求 | 落点 | 现状 |
| --- | --- | --- | --- |
| 场景选择 | 每个场景卡片带 `SIMULATED` 徽标，并说明全部为模拟推演 | `apps/web/src/App.tsx` 的 `ScenePicker` | 已覆盖 |
| 房间内 | 场景名旁标注 `SIMULATED` | 房间页 `room-scene` | 已覆盖 |
| 内容数据 | 每个场景 `simulated: true`，schema 强制 | `packages/content/schema/content-schema.json`、`packages/content/content/*.json` | 已覆盖（`schema:content` 校验） |
| 页脚 | 每屏常驻模拟推演声明，来自投影 `labels.simulatedNotice` | `App.tsx` footer | 已覆盖 |
| README | 「重要声明」段首条 | `README.md` | 已覆盖（CI `hygiene` 检查 `SIMULATED` 关键字） |

## 2. AI 身份标识

| 位置 | 要求 | 落点 | 现状 |
| --- | --- | --- | --- |
| 标签常量 | 固定「AI 模拟，非真人」，全角逗号 | `packages/protocol/src/constants.ts`（`LABEL_AI_SIMULATED`） | 已覆盖（CI 拦括号版与半角版） |
| 顶栏 | 陪练局常驻徽标，无关闭入口 | 房间页 header | 已覆盖 |
| 消息流 | 对话记录说明 + 对方发言标签标 `AI` | 房间页 transcript | 已覆盖 |
| 结算 | 复盘卡片内再次标注 | 房间页 settled | 已覆盖 |
| 入口 | 建房页说明「陪练走本地规则引擎，不看你的线索」 | 建房表单 | 已覆盖 |
| 引擎不可用 | `AI_ENGINE=hosted` 时拒绝 AI 房间（`E_AI_UNAVAILABLE`），不静默降级 | `apps/server/src/core.ts` | 已覆盖（单测断言） |
| 真人匹配 | 不得静默替换为 AI；只有显式「和 AI 陪练开局」才进 AI 房 | `room.create.withAi` | 已覆盖 |

## 3. 免责声明（不诊断、不评估、不宣称疗效）

| 位置 | 要求 | 落点 | 现状 |
| --- | --- | --- | --- |
| 内容 notice | 每个场景声明「模拟推演…不是心理咨询…不用于评估或诊断」 | `meta.notice`（5 个场景） | 已覆盖 |
| 入口帮助 | 「这是什么」「如果你正处在困难中」两段 | `HelpPanel` | 已覆盖 |
| 复盘 | 「只描述沟通方式，不评价人，也不是任何评估结论」 | 复盘卡片 | 已覆盖 |
| 禁用词 | 不出现疗效类断言 | 全仓 `*.md` / `*.json` | CI `hygiene` 检查 |
| 危机资源 | 不冒充危机干预渠道，指向当地紧急服务/专业机构 | `README.md`、`HelpPanel` | 已覆盖 |

## 4. 帮助说明

| 位置 | 要求 | 落点 | 现状 |
| --- | --- | --- | --- |
| 入门 | 场景选择 + 建房 + 加入房间的说明文案 | `ScenePicker`、建房表单 | 已覆盖 |
| 玩法 | 语句卡、自由文本开关、AI 陪练三条说明 | 建房表单、房间内各面板 | 已覆盖 |
| 隐私 | 无需注册、房间码不是凭证、房间 30 分钟回收 | `HelpPanel` | 已覆盖 |
| 审核 | 自由文本说明「发送前会检查，未通过不进入记录、不消耗回合」 | `SpeakPanel` | 已覆盖 |
| 拦截文案 | 命中审核时中性表述，不指责、不复述原文 | `E_TEXT_REJECTED` 固定文案 | 已覆盖（单测断言无规则细节） |

## 5. 已知缺口（不隐瞒）

- **没有具体热线号码**：不同地区资源不同，写死号码反而可能误导；只给「当地紧急服务 / 专业机构」的方向。
- **没有举报与人工审核通道**：阶段一是匿名房间 + 固定规则审核，不具备内容安全承诺（见 ADR 0005）。
- **复盘不是量表**：复盘文案由内容作者撰写，不含计分结论，也不做跨局比较。

## 6. 核对方式

```bash
pnpm schema:content   # 内容层 SIMULATED 与 notice
pnpm protocol:contract # 标签常量与错误码契约
pnpm test:web          # 投影归约与对比度
pnpm test:e2e          # 界面三处 AI 标识、场景 SIMULATED、帮助说明（compliance.spec.ts）
```

CI 的 `hygiene` job 另外守护：README 必含三条声明、固定标签必须全角逗号、禁用疗效类断言。
