/**
 * @rb/engine —— 舞台引擎。
 *
 * 硬约束：不读时钟、不取随机、不做 IO。时间与随机种子一律由调用方经 ReduceCtx 传入。
 * 阶段一（W1-0）只建立包骨架；W1-2 填充状态机、判定与计分重算。
 */

/** 包的自我标识，便于日志与集成测试确认加载了正确实现。 */
export const ENGINE_PACKAGE = "@rb/engine" as const;
