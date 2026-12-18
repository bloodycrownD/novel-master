/**
 * 文件历史服务端口：登记表 `fileHistoryService` 行对外满足的契约（实现 FileHistoryService，
 * 应用端经 `@novel-master/core/service/vfs` 消费）。
 *
 * @module api/service/vfs/port/vfs-file-history.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { FileHistoryEntry } from "@/api/model/vfs/file-history-entry.js";

/** 文件历史服务：按显示口径列出版本序列、还原到某一版。 */
export type VfsFileHistoryService = {
    listHistory(path: string): Promise<Result<readonly FileHistoryEntry[], AppError>>;
    restoreToVersion(path: string, version: number): Promise<Result<{ restoredVersion: number }, AppError>>;
};
