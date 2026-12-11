/**
 * VFS 文件历史绑定面类型（登记表 `fileHistory` 行的返回形：conn 由行体绑定，
 * 方法即 FileHistory 同一函数）。
 * 定义逐字搬自 api/factory/vfs/vfs-runtime-factory.ts 的本地 type（工厂目录
 * 退役后归此并转出）。
 *
 * @module api/model/vfs/vfs-file-history-bound
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { FileHistoryEntry } from "./file-history-entry.js";

/** 文件历史绑定面：conn 由工厂绑定，方法即 FileHistory 同一函数。 */
export type VfsFileHistoryBound = {
    listHistory(path: string): Promise<Result<readonly FileHistoryEntry[], AppError>>;
    restoreToVersion(path: string, version: number): Promise<Result<{ restoredVersion: number }, AppError>>;
};
