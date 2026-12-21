# 贡献指南

感谢关注《共鸣之桥 / Resonance Bridge》。这个仓库当前处于 **0.x 架构阶段**，先把边界说清楚，比先收代码更重要。

## 0.x 期接受什么

| 类型 | 是否接受 | 说明 |
| --- | --- | --- |
| 缺陷报告（Issue） | ✅ | 请附复现步骤与运行环境 |
| 文档修订（PR） | ✅ | 错别字、表述不清、示例失效 |
| 内容问题（Issue） | ✅ | 场景措辞、线索歧义、标签缺失 |
| 功能 PR | ❌ | 0.x 期不接受，请先开 Issue 讨论方向 |
| 依赖升级 PR | ⚠️ | 请先开 Issue 说明必要性，避免无谓体积增长 |
| 安全漏洞 | 🔒 | **不要开公开 Issue**，见 [SECURITY.md](SECURITY.md) |

## 提交前必须自检

- [ ] **没有密钥**：任何 token、私钥、`.env`、连接串都不进提交（CI 的 `secrets` job 会扫全历史）。
- [ ] **没有真实对话**：不得粘贴真实聊天记录、真实姓名、可识别个人的细节。演示内容一律标注 `SIMULATED`。
- [ ] **没有内部资料**：`docs/internal/`、成本与预算文档、威胁模型清单不入公开仓。
- [ ] **固定标签写法**：AI 陪练统一写作「AI 模拟，非真人」（全角逗号）。
- [ ] **不宣称疗效**：本项目是沟通练习工具，不是心理咨询；文档与文案中不得出现疗效类断言。

## 本地开发

### 环境

| 项 | 要求 | 说明 |
| --- | --- | --- |
| Node | `>= 22.6` | 服务端用到 `node:sqlite`，低版本跑不起来 |
| pnpm | 10.x（`packageManager` 已锁定 10.12.4） | `corepack enable` 即可，不需要全局装 |
| Docker | **不需要** | 全部本地跑；没有 compose 路径 |
| 外部数据库 | **不需要** | 默认内存存储；要落盘就把 `RB_DB` 指到一个 SQLite 文件 |

### 起服务

```bash
pnpm install --frozen-lockfile   # 不改锁文件
./scripts/dev.sh                 # 构建共享包 → server:8787 → web:5173，Ctrl-C 一起收
```

- 页面：`http://localhost:5173/`；WebSocket 走**同源** `/ws`，由 Vite 代理到 8787。
- 健康检查：`http://localhost:8787/healthz` 应返回 `{"ok":true,...}`。
- 端口被占时先停旧进程再起；`scripts/dev.sh` 的 trap 会把两侧一起收掉。
- `RB_DB=./dev.sqlite ./scripts/dev.sh` 让事件落盘（默认纯内存，重启即清空）。
- 只想起一侧：`pnpm dev:server` / `pnpm dev:web`；客户端要连别的后端时用 `VITE_WS_URL` 覆盖。

### 跑测试

CI 的 12 个检查各自对应一条本地命令，改完对应模块至少跑一次自己那条：

| CI check 名（精确） | 本地命令 | 覆盖范围 |
| --- | --- | --- |
| `hygiene` | 无本地脚本，CI 内联 bash（照 `.github/workflows/ci.yml` 的 `hygiene` job 手工跑） | 禁入库路径、LICENSE 占位符、README 声明、固定标签全角逗号、禁用词 |
| `secrets` | gitleaks（本地可不装，CI 会扫） | 密钥与凭证泄漏 |
| `typecheck` | `pnpm build && pnpm typecheck` | 全仓构建 + 类型检查 |
| `test:engine` | `pnpm test:engine` | 状态机、判定、投影、回放 |
| `test:isolation` | `pnpm test:isolation` | 信息隔离断言（含负例） |
| `test:ai` | `pnpm test:ai` | 规则陪练引擎 |
| `schema:content` | `pnpm schema:content` | 五个场景 JSON 的结构校验 |
| `protocol:contract` | `pnpm protocol:contract` | schema / CFJ / 哈希向量 |
| `test:server` | `pnpm test:server` | 房间、幂等、限流、重连、文档契约 |
| `test:content` | `pnpm test:content` | 内容包单测 |
| `test:web` | `pnpm test:web` | 客户端归约、哈希校验、对比度 |
| `e2e` | 见下 | Playwright 双浏览器整局、重连、隔离、可访问性 |
| `docker:build` | `docker build -t resonance-bridge .` | 镜像能否构建（只 build 不 push；**未**接入必需检查） |

端到端在仓库根目录跑（`e2e` job 的等价物）：

```bash
pnpm build
pnpm test:e2e
```

本机只有系统 Chrome、没有 Playwright 自带 chromium 时：

```bash
cd apps/web
CI=1 PLAYWRIGHT_CHROMIUM_PATH=/opt/google/chrome/chrome PLAYWRIGHT_NO_SANDBOX=1 \
  ./node_modules/.bin/playwright test e2e/isolation.spec.ts --reporter=list
```

> `CI=1` 会让 Playwright 用配置里的 `webServer` 自己 build 并起 server + Vite；不加时它会复用你已经在跑的
> 5173 / 8787，端口被占则会直接报错退出。

提交前请保证 `pnpm build`、`pnpm typecheck` 与改动相关的那几条测试全绿——CI 会按上表逐条重跑。

## 提 PR

1. 从最新 `main` 切分支：`git checkout -b fix/<主题>` / `feat/<主题>` / `docs/<主题>` / `test/<主题>`。
2. 一个 PR 只做一件事；骨架类改动压缩为单个提交，避免 `git blame` 噪声。
3. 推送前先 `git fetch origin && git rebase origin/main`，让 CI 跑在最新基线上。
4. PR 描述写清：**改了什么、为什么、怎么验证**（贴本地命令与结果，负例更好）；涉及行为变化时同步更新
   `docs/architecture.md` 或 `docs/protocol.md`。
5. 等 12 个检查全绿再合并，合并方式 **squash**，合并后删除分支。
6. 不用 `--force` 推 `main`，不绕过检查，不手改已发布的构建产物。

## 提交信息

采用 Conventional Commits 前缀，正文用中文，写清楚「为什么」而不只是「改了什么」：

```
feat: 新能力        fix: 缺陷修复      docs: 文档
chore: 杂务        ci: 流水线        test: 测试
refactor: 重构     content: 场景与线索内容
```

示例：

```
fix(server): session.resume 按 lastSeq 处理并驱逐同角色旧连接

同角色两条连接会共享一座位的写权限……
```

- 作用域用包名或层名：`server` / `web` / `protocol` / `engine` / `content` / `ai` / `docs`。
- 首行不超过 ~72 字符；正文说明动机、影响面与验证方式。
- 提交信息里不要出现真实姓名、真实对话、内部任务编号以外的敏感信息。


## 开发者原创声明（DCO）

本项目不要求签署 CLA，但要求每个提交隐含 DCO 1.1 声明：

```
Signed-off-by: 你的名字 <你的邮箱>
```

用 `git commit -s` 自动附加。含义是：你有权提交这段代码，并同意以本仓库的 MIT 许可分发。

## 评审与合并

- 所有改动走 Pull Request，**不直推 `main`**。
- 合并方式为 **squash**，一个 PR 对应一个提交，合并后删除分支。
- 必过检查是 CI 的 12 条（`hygiene`、`secrets`、`typecheck`、`test:engine`、`test:isolation`、`test:ai`、
  `schema:content`、`protocol:contract`、`test:server`、`test:content`、`test:web`、`e2e`），
  任何一条红都不合并；改哪一层就本地先跑对应那条（见上表）。
- 评审意见针对改动，不针对人。请遵守 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。

## 许可

你提交的贡献将以 [MIT](LICENSE) 许可发布。项目名称「共鸣之桥 / Resonance Bridge」与标识不在许可范围内。
