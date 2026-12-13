/**
 * VFS 文件历史绑定面（登记表 `fileHistory` 行的返回形：conn 由行体绑定，
 * 方法即 FileHistory 同一函数）。
 *
 * 归位记录（repo-as-parameter 规则二账本归位，2026-12-13）：api/model 是纯逻辑
 * 声明面，类型上不许声明返回 Promise 的成员；本绑定面的实现与消费方都在服务侧
 * （api/service/vfs/impl/file-history-view.service 的 FileHistoryView implements，
 * 应用端经 `@novel-master/core/service/vfs` 消费），按「服务端口旁边」落位本文件，
 * 原 api/model/vfs/vfs-file-history-bound.ts 退役（该文件本就逐字搬自退役的
 * api/factory/vfs/vfs-runtime-factory.ts 本地 type）。
 *
 * @module api/service/vfs/port/file-history.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { FileHistoryEntry } from "@/api/model/vfs/file-history-entry.js";

/** 文件历史绑定面：conn 由工厂绑定，方法即 FileHistory 同一函数。 */
export type VfsFileHistoryBound = {
    listHistory(path: string): Promise<Result<readonly FileHistoryEntry[], AppError>>;
    restoreToVersion(path: string, version: number): Promise<Result<{ restoredVersion: number }, AppError>>;
};
