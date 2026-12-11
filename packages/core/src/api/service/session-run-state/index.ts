/**
 * 会话 run 状态服务出口（`@novel-master/core/service/session-run-state`）：
 * 结算入参类型与持久层服务端口。行模型与 token 源类型走
 * `@novel-master/core/model/session-run-state`（结算入参的数据类型真源已随
 * service-rules 收口上移 `api/model`，本出口保留同名转出）；装配走
 * `@novel-master/core/registry`。
 *
 * @module api/service/session-run-state
 */

export type { SessionRunStateSettleInput } from "./port/session-run-state.port.js";
export type { SessionRunStateService } from "./port/session-run-state.port.js";
