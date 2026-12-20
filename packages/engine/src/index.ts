/**
 * @rb/engine —— 舞台引擎。
 *
 * 硬约束：不读时钟、不取随机、不做 IO；时间与内容一律经参数传入。
 * 对外只暴露四类能力：建局/入座、reduce、投影、回放。
 */

export * from "./types.js";
export { createInitialState, joinSeat, seatAi, reduce, solutionOf } from "./reduce.js";
export type { InitialStateOptions, Solution } from "./reduce.js";
export { computeScore, spokenCounts } from "./score.js";
export type { Score } from "./score.js";
export { projectRoleView, peerOf } from "./project.js";
export type { ProjectOptions } from "./project.js";
export { appendStoredEvent, replay } from "./replay.js";
export type { ReplayDivergence, ReplayResult, StoredEvent } from "./replay.js";
