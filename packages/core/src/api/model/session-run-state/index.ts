/**
 * 会话 run 状态域数据契约出口（`@novel-master/core/model/session-run-state`）：
 * 运行状态模型与 token 源类型。状态随会话行 `run_state` 列持久化，读写走
 * 会话仓储；不再有独立服务出口。
 *
 * @module api/model/session-run-state
 */

export type { SessionRunState, SessionRunStatus, StreamTokenSource } from "./session-run-state.js";
