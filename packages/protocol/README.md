# @rb/protocol — 协议与数据契约

本包是**客户端与服务端之间唯一的契约层**：消息信封、事件类型、错误码、会话凭证格式都在这里定义，
两侧都只依赖它，不各自复制一份类型。

## 职责

- 用 Zod 定义并导出运行时可校验的 schema（房间、事件、RoleView、错误码）
- 定义协议版本号与兼容策略（0.x 期不承诺向后兼容，但版本号必须显式出现）
- 提供线上消息的双哈希计算（用于一致性校验与回放比对）

## 边界

- **不含业务规则**：状态如何演进属于 `packages/engine`，本包只描述“长什么样”。
- **不含 IO**：不发请求、不建连接、不读环境变量。
- 不依赖 `apps/*` 与 `services/*`，依赖方向单向。

## 状态

首提**无 `package.json`**，仅占位。W1 第一个 PR 引入 `pnpm` workspace 与本包骨架，
同时落地 `docs/protocol.md` 中的四张表。

## 相关文档

- 协议四表与错误码：[docs/protocol.md](../../docs/protocol.md)
- 架构基线：[docs/architecture.md](../../docs/architecture.md)
