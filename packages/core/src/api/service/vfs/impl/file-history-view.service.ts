/**
 * 文件历史视图（登记表 `fileHistory` 行体；对象装配方案行表「fileHistory 行补成类
 * FileHistoryView」）：逻辑逐字搬自 core-rows.ts 的 fileHistory 行体（来源
 * VfsRuntimeFactory.createFileHistory），成员与原绑定面 {@link VfsFileHistoryBound}
 * 相同，conn 在 FileHistory 本体类内经取值属性取当代连接。
 *
 * @module api/service/vfs/impl/file-history-view.service
 */

import { FileHistory } from "@/internal/domain/manager/vfs/file-history.manager.js";
import type { VfsFileHistoryBound } from "@/api/model/vfs/vfs-file-history-bound.js";

/** 文件历史绑定面（conn 由 FileHistory 本体自取，方法即 FileHistory 同一函数）。 */
export class FileHistoryView implements VfsFileHistoryBound {
    listHistory(path: string) { return FileHistory.listHistory(path); }

    restoreToVersion(path: string, version: number) { return FileHistory.restoreToVersion(path, version); }
}
