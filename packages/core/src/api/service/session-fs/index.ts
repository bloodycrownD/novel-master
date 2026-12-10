/**
 * Session 文件系统服务出口（`@novel-master/core/service/session-fs`）。
 * 回滚守卫与 RollbackOptions 走 `@novel-master/core/service/message-checkpoint`；
 * isSessionFsError 不再经公共层（service-rules §三 收回
 * `internal/domain/component/common/error-domain-guards`）。
 *
 * @module api/service/session-fs
 */

export type { SessionFsService } from "./port/session-fs.port.js";
