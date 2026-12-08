/**
 * 会话 run 状态服务出口（`@novel-master/core/service/session-run-state`）：
 * 结算入参类型。行模型与 token 源类型走
 * `@novel-master/core/model/session-run-state`；装配走 `@novel-master/core/factory`。
 *
 * @module api/service/session-run-state
 */

export type { SessionRunStateSettleInput } from "./port/session-run-state.port.js";
