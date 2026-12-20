# @rb/testkit — 测试与泄漏扫描工具箱

本包是**唯一允许“站在开发者视角作弊”的地方**：它知道所有人的线索，用来断言每个角色只看到了自己该看的。

## 职责

- **投影断言**：给定完整状态与角色，断言 `RoleView` 中不含对方私有字段（深比较 + 字段白名单双保险）
- **泄漏扫描**：对序列化后的客户端载荷做关键词与结构扫描，发现对方线索文本、内部字段名即失败
- **确定性回放**：把事件日志灌回 `packages/engine`，断言最终状态与快照一致
- **负例夹具**：故意构造“泄漏版”载荷，确保上面的断言真的会红（防止空转的绿色）

## 边界

- 只被测试与 CI 使用，**不得进入任何生产构建产物**
- 不包含真实数据；所有夹具均为构造值
- 不替代端到端测试：它验证“投影正确”，不验证“界面好看”

## 状态

W1-3 已落地：

| 能力 | 入口 |
| --- | --- |
| 隔离断言 | `assertProjectionIsolation({ view, content, role })`、`findLeaks` |
| 一步到位检查 | `projectAndCheck(state, content, { seq, presence })`：产出 → 协议校验 → 隔离断言 |
| 负例夹具 | `makeLeakyView`（schema 合法但泄漏）、`makeViewWithExtraField`（strict schema 必拒） |
| 回放对拍 | `assertDeterministicReplay(log, initialState, ctx)` |

7 个用例，其中三条是**负例必红**：泄漏版投影必须被隔离断言抓到、多字段投影必须被
strict schema 拒绝、篡改事件后回放必须报分歧。另有真实内容 `bridge-01` 的
content↔engine 兼容性集成测试。
