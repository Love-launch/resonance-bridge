# 客户端（apps/web）

React 19 + TypeScript + Vite 的浏览器客户端。

## 职责

- 承载玩法界面：房间入口、线索卡、语句卡与限字发言、桥梁搭建、局末复盘
- 只消费服务端下发的**角色投影**（`RoleView`）；本地不持有完整局数据
- 展示合规标识：AI 陪练处始终显示「AI 模拟，非真人」，不可关闭
- 断线重连与状态重放（依赖服务端事件日志，不在本地“补算”）

## 边界

- **不做权威判定**：本地推断仅供界面反馈，最终以服务端事件为准
- 不计算任何分数：计分不在产品里（ADR 0007），复盘只描述沟通方式，分数不进投影、不进事件
- 不包含任何服务端密钥；构建产物中不得出现 `rb_sess_` 之类的凭证

## 关于 `dev/hotseat`

单人演示路径如有需要，只能放在 `apps/web/src/dev/hotseat/`，且必须：

- 该目录 README 首行声明「非产品路径、无信息隔离、不得用于联机」
- CI 不构建该入口，不进入正式产物

首提**不包含**该目录，原因见 [docs/prototype/README.md](../../docs/prototype/README.md)。

## 状态

W2-2 已按 `RoleView.actions` 白名单开放玩法动作；W4 补齐场景选择、混合沟通与 AI 陪练入口：

| 能力 | 位置 |
| --- | --- |
| WebSocket 连接与动作发送 | `src/useRoom.ts`（默认连同源 `/ws`，dev 由 Vite 代理到 8787；`VITE_WS_URL` 可覆盖） |
| 场景目录 | `src/contentApi.ts`（同源 `GET /content`；`VITE_WS_URL` 有值时按同一源推导，只读公开元数据） |
| 消息归约 + `viewHash` 校验 | `src/roomState.ts`（哈希不一致时界面明确告警，不静默渲染） |
| 界面 | `src/App.tsx`：场景选择、房间入口、本方线索、公开桥段、语句卡 / 自由文本发言、指定段落、提交桥梁、复盘已读、帮助说明 |
| AI 陪练 | 「和 AI 陪练开局」；`peerStatus.ai` 驱动顶栏、消息流、结算三处标识 |
| 单测 | `test/roomState.test.ts`（归约与哈希校验）、`test/contrast.test.ts`（配色对比度 ≥ 4.5:1） |
| 双浏览器端到端 | `e2e/dual-browser.spec.ts`（整局：6+2 次发言、6 段指定、提交、复盘已读；`pnpm test:e2e`，根目录执行） |
| 其他端到端 | `e2e/{scene-select,free-text,ai-partner,accessibility,compliance,isolation,reconnect}.spec.ts`（场景选择、混合沟通与审核、单人陪练整局、可访问性、标识与声明、帧层 + 界面级信息隔离、断线重连） |

自由文本由房间级开关控制（默认关闭），发送前会过一次服务端入站审核；被拦的内容不会进入对话记录，也不消耗回合。
文案与标识的逐项核对见 [docs/compliance-checklist.md](../../docs/compliance-checklist.md)。

按钮只按投影里的 `actions` 开放：不在白名单的动作直接禁用，不做本地推算，也不存在「能点但服务端不支持」的路径。

## 可访问性基线（W3-5）

- **键盘**：所有动作都是原生按钮与下拉，Tab 顺序即 DOM 顺序；入口（填名字 → 建房）与「我已就绪」可纯键盘完成。
- **焦点可见**：`:focus-visible` 统一 2px 焦点环（`--focus`），鼠标点击不留框；e2e 会读 `getComputedStyle` 断言它真的生效。
- **对比度**：正文/次要文字 ≥ 4.5:1、焦点环 ≥ 3:1、禁用态不透明度 ≥ 0.5；`test/contrast.test.ts` 直接解析 `styles.css` 的 CSS 变量算 WCAG 比值，改配色即被拦住。
- **语义**：`main` 地标、`h1/h2` 层级；线索与桥梁进度是带 `aria-label` 的列表；阶段徽标 `role=status` + `aria-live=polite`（阶段变化会被播报）；
  语句卡按钮的名称是「说出：<卡片文案>」；桥梁段落用「待确认 / 已确认」文字标注，不只靠边框颜色。

端到端会起两个真实进程（`apps/server` 内存存储 + Vite dev，`--strictPort` 占 5173），用两个浏览器上下文各连一条 WebSocket。
它跑的是**整局**，同时充当限流校准的测量样本：结尾打印一行 `[calibration]`（整局耗时、单侧发言连发跨度、动作数），
中途任何一次被限流都会让页面出现错误区，测试直接红。阈值定案见 [../docs/decisions/0004-rate-limit-ttl-calibration.md](../docs/decisions/0004-rate-limit-ttl-calibration.md)。
CI 里由 `e2e` job 跑：`pnpm --filter @rb/web exec playwright install --with-deps chromium` 装浏览器、`pnpm build` 先出 dist，再 `pnpm test:e2e`；失败时上传 trace。
本机只有系统 Chrome 时：`PLAYWRIGHT_CHROMIUM_PATH=/opt/google/chrome/chrome PLAYWRIGHT_NO_SANDBOX=1 pnpm test:e2e`。
`reuseExistingServer` 仅在非 CI 下为真——本地可以复用已起的 dev server，CI 下端口被占就报错，避免假绿。

