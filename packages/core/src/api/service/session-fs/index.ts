/**
 * Session 文件系统服务出口（`@novel-master/core/service/session-fs`）。
 * 回滚守卫与 RollbackOptions 走 `@novel-master/core/service/message-checkpoint`，
 * isSessionFsError 走 `@novel-master/core/common`。
 *
 * @module api/service/session-fs
 */

export type { SessionFsService } from "./port/session-fs.port.js";
