## 这个 PR 做了什么

<!-- 一句话说明目的；一个 PR 只做一件事 -->

## 改动范围

- [ ] 文档 / 配置
- [ ] `packages/protocol`
- [ ] `packages/engine`
- [ ] `packages/content`
- [ ] `packages/testkit`
- [ ] `apps/server`
- [ ] `apps/web`
- [ ] `services/ai`
- [ ] CI / 仓库设置

## 红线自检（必须全部勾选）

- [ ] **无密钥**：没有 token、私钥、`.env`、真实连接串；本地已跑过 `gitleaks detect`
- [ ] **无真实对话**：没有粘贴真实聊天记录或可识别个人的信息
- [ ] **含 SIMULATED 标注**：新增的场景、线索、评分等演练数据均标注为模拟推演
- [ ] **无内部资料**：未包含 `docs/internal/`、成本/预算、威胁模型清单
- [ ] **标签写法**：AI 陪练相关文案统一为「AI 模拟，非真人」
- [ ] **不宣称疗效**：没有疗效类断言（本项目不是心理咨询）

## 验证方式

<!-- 跑了什么命令、看到什么结果；暂无自动化检查时写清人工核对步骤 -->

```bash
# 例：pnpm test / pnpm -F @rb/engine test
```

## 关联

Closes #
