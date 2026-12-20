# 共鸣之桥 · Resonance Bridge

> 一款**双人联机**的心理沟通练习游戏：两人各持一部分线索，只能通过受限的沟通方式配合，
> 把一座「共鸣之桥」搭过河。主题是**掌握沟通艺术**——练习倾听、提问与把约束说清楚。

## 重要声明（请先读）

- **全部演练内容均为 SIMULATED（模拟推演）**：场景、人物、线索与评分都是设计值，
  不对应任何真实个案，**不用于心理诊断、治疗或疗效判断**。
- 本项目是**沟通练习工具，不是心理咨询**。它不宣称、也无法提供任何治疗效果。
  如你或他人正处于危险中，请联系当地紧急服务、专业机构或你信任的人；
  本项目**不是危机干预渠道**。
- AI 陪练在界面上**始终标注「AI 模拟，非真人」**，且不可关闭；
  在顶栏、消息流与结算三处常驻。与真人匹配时，系统**不会**在你不察觉的情况下把对手替换为 AI。
- 逐项文案与标识自查见 [docs/compliance-checklist.md](docs/compliance-checklist.md)。

## 玩法（30 秒版）

1. 一人创建房间，把 6 位房间码给对方（或点邀请链接）；
   没有同伴时可以点「和 AI 陪练开局」，与本地规则陪练对局。
2. 两人各看到**自己那一半**线索；对方的线索在你这里不存在。
3. 用「语句卡」沟通；建房时若打开自由文本开关，双方都能发 ≤48 字的句子（发送前有一次入站检查）。
4. 桥搭成 / 搭错，局末给出一份**关于沟通方式**的复盘（不是关于你这个人）。

## 技术形态

| 层 | 选型 |
| --- | --- |
| 客户端 | React 19 + TypeScript + Vite（`apps/web`） |
| 服务端 | Node 22 + TypeScript，权威状态 + WebSocket（`apps/server`） |
| 共享内核 | `packages/engine`（纯函数，事件溯源）、`packages/protocol`（Zod schema） |
| 内容 | `packages/content`（JSON，首发 5 个场景，带 `SIMULATED` 标记与校验） |
| AI 陪练 | `services/ai`（服务端侧，只读角色投影，看不到对方线索） |
| 存储 | SQLite（单机），可用 SQLite 复制做备份 |

## 开发

> 当前处于 **W4 收尾阶段**：阶段四内容（场景选择、混合沟通、AI 陪练入口、文案与标识自查）已落地；
> CI 四阶段齐全（含双浏览器 e2e）、首发 5 个场景、限流阈值按整局数据校准（0.x 期不承诺协议兼容）。

```bash
pnpm install      # 安装 workspace 依赖（Node >= 22）
pnpm typecheck    # 全仓类型检查
pnpm build        # 全仓构建
pnpm test         # 全仓单测
pnpm schema:content   # 场景内容校验（schema + 跨字段规则）
pnpm protocol:contract # 协议契约测试
pnpm test:server      # 服务端测试（含 TTL / 限流 / 落盘计数 / 阈值校准）
pnpm test:web         # 客户端归约、哈希校验与对比度测试
pnpm test:e2e         # 双浏览器整局 + 可访问性（需先 pnpm build）
./scripts/dev.sh  # 一键本地起 server + 客户端
pnpm dev:server   # 权威服务端（PORT / RB_DB / RB_ROOM_TTL_MS 见 apps/server）
pnpm dev:web      # 客户端（默认连同源 /ws，VITE_WS_URL 可覆盖）
```

双浏览器端到端已进 CI（`e2e` job：装 Chromium → 构建 → 起 server+Vite 两进程），PR 与 `main` 都跑；
本机只有系统 Chrome 时的用法见 [apps/web/README.md](apps/web/README.md)。

包结构：`packages/{protocol,engine,content,testkit}`、`apps/{server,web}`、`services/ai`。
架构与协议基线见 [docs/architecture.md](docs/architecture.md) 与 [docs/protocol.md](docs/protocol.md)。
部署边界（只支持单实例）与免费临时预览步骤（本地脚本 + cloudflared）见 [docs/deployment.md](docs/deployment.md)；
设计与取舍记录见 [docs/decisions/](docs/decisions/)（沟通模式、限流与 TTL、混合沟通、AI 陪练入口）。

## 贡献

见 [CONTRIBUTING.md](CONTRIBUTING.md)。0.x 期**不接受功能 PR**，欢迎 Issue 与文档修订。
安全问题请**不要**开公开 Issue，见 [SECURITY.md](SECURITY.md)。

## 许可证

代码以 [MIT](LICENSE) 发布。**项目名称「共鸣之桥 / Resonance Bridge」与标识不在许可范围内。**
第三方依赖许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
