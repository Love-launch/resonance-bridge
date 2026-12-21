# @rb/content — 内容生产与校验

本包存放**全部演练内容**：场景、双角色线索、语句卡、复盘文案。

## 硬性要求

- 每个场景必须带 `simulated: true` 与版本号；缺失即校验失败。
- 线索分为两名角色各自的私有集合，**任何一条线索不得同时出现在两侧**。
- 每个段落必须**恰好**被一条线索约束；且每个角色**至少 3 段**必须依赖对方的线索才能确定
  （`MIN_CROSS_ROLE_SEGMENTS`），否则一方能独解，信息隔离就失去意义。
- 线索可声明 `requiresEvidence`：要求玩家给出依据，避免“猜对即得分”。
- 场景采用固定五段结构（开场 → 信息交换 → 约束收紧 → 搭建 → 复盘）。
- 复盘文案只描述**沟通方式**，不评价人，不使用诊断或疗效类表述。

## 职责

- 场景 JSON 的存放与目录约定
- 基于 `schema/content-schema.json` 的校验入口（CI 中作为必过检查）
- 构建时把 schema 与 `content/*.json` 复制进 `dist/`：运行期只依赖构建产物，不读仓库 `docs/`、不依赖 CWD
- 内容变更的影响面提示（哪些场景复用了同一批语句卡）

## 边界

- 不执行判定逻辑（属于 `packages/engine`）
- 不渲染界面（属于 `apps/web`）
- 不包含内部草稿与法务待确认内容

## 状态

W1-6 落地内容管线，W3-2 扩到首发五个场景：

| 场景 | 标题 | 段数 | 回合上限 |
| --- | --- | --- | --- |
| `bridge-01` | 涨水的河 | 6 | 10 |
| `bridge-02` | 夜里的渡口 | 6 | 10 |
| `bridge-03` | 老城的石阶 | 6 | 10 |
| `bridge-04` | 山谷的风 | 6 | 12 |
| `bridge-05` | 节日的桥 | 6 | 10 |

五个场景都是 6 段、两侧各 3 条线索（信息 3/3 对半分）、8 张语句卡、3 条复盘观察；
`bridge-01` 与 `bridge-03` 需要玩家在指定段落时说明依据（`requiresEvidence`）。

- `src/validate.ts`：以 [content-schema.json](schema/content-schema.json) 为唯一真源（Ajv 2020-12），
  并补四类跨字段规则：线索 id 全局唯一、每段恰好一条 `constraint`、
  同一线索文本不得同时出现在两侧、每个角色至少 3 段必须依赖对方线索（`MIN_CROSS_ROLE_SEGMENTS`）
- `src/index.ts`：`loadContent` / `listContentIds` / `loadAllContent`，失败返回错误数组而不是抛异常
- `src/cli.ts`：`pnpm schema:content` 扫描 `content/*.json` 全部文件，CI 用它做内容门禁
- 单测覆盖正例与五类负例（缺 `simulated`、段落重复约束、两侧线索同文、走法越界、一方独揽线索），
  并对五个场景逐个断言「≥3 段依赖对方」与六段全覆盖

> 注意：本包只做「内容 → 结构性校验」，不做加载后到引擎的运行时判定；
> 与 `@rb/engine` 的结构兼容性由 `@rb/testkit` 的集成测试守住。
