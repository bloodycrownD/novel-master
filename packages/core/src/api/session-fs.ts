/**
 * Session 文件系统服务的公开入口（回滚守卫与 RollbackOptions 已移至
 * `@novel-master/core/message-checkpoint`，isSessionFsError 走 `@novel-master/core/errors`）。
 *
 * @module api/session-fs
 */

export type { SessionFsService } from "./service/session-fs/port/session-fs.port.js";
