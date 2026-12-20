# @rb/content — 内容生产与校验

本包存放**全部演练内容**：场景、双角色线索、语句卡、复盘文案。

## 硬性要求

- 每个场景必须带 `simulated: true` 与版本号；缺失即校验失败。
- 线索分为两名角色各自的私有集合，**任何一条线索不得同时出现在两侧**。
- 线索可声明 `requiresEvidence`：要求玩家给出依据，避免“猜对即得分”。
- 场景采用固定五段结构（开场 → 信息交换 → 约束收紧 → 搭建 → 复盘）。
- 复盘文案只描述**沟通方式**，不评价人，不使用诊断或疗效类表述。

## 职责

- 场景 JSON 的存放与目录约定
- 基于 `docs/content-schema.json` 的校验入口（CI 中作为必过检查）
- 内容变更的影响面提示（哪些场景复用了同一批语句卡）

## 边界

- 不执行判定逻辑（属于 `packages/engine`）
- 不渲染界面（属于 `apps/web`）
- 不包含内部草稿与法务待确认内容

## 状态

W1-6 已落地：

- \`content/bridge-01.json\`：首个可玩场景（6 段、两侧各 3 条线索、8 张语句卡、3 条复盘观察）
- \`src/validate.ts\`：以 [docs/content-schema.json](../../docs/content-schema.json) 为唯一真源（Ajv 2020-12），
  并补三类跨字段规则：线索 id 全局唯一、每段恰好一条 \`constraint\`、同一线索文本不得同时出现在两侧
- \`src/index.ts\`：\`loadContent\` / \`listContentIds\` / \`loadAllContent\`，失败返回错误数组而不是抛异常
- \`src/cli.ts\`：\`pnpm schema:content\`，CI 用它做内容门禁
- 8 个单测覆盖正例与四类负例（缺 \`simulated\`、段落重复约束、两侧线索同文、走法越界）

> 注意：本包只做「内容 → 结构性校验」，不做加载后到引擎的运行时判定；
> 与 \`@rb/engine\` 的结构兼容性由 \`@rb/testkit\` 的集成测试守住。
