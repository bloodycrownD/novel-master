/**
 * session 域数据契约出口（`@novel-master/core/model/session`）：session-fs
 * 服务的装配选项类型（经 `./model/*` 通配出口消费，无需单登记 exports 键）。
 * 会话运行状态走 `@novel-master/core/model/session-run-state`；会话 KKV 走
 * `@novel-master/core/model/session-kkv`。
 *
 * @module api/model/session
 */

export type { SessionFsServiceOptions } from "./session-fs-options.js";
export { Session } from "./session.js";
export type { SessionCopyStatus } from "./session.js";
