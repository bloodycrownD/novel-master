/**
 * VFS 导入导出统一服务端口（`@novel-master/core/service/vfs` 的 io 面）。
 *
 * @module api/service/vfs/port/vfs-io.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { VfsExportedFiles, VfsImportFileEntry, VfsImportFilesOutcome, VfsImportOutcome } from "@/api/model/vfs/vfs-io.js";

/** VFS 导入导出服务：zip / 角色卡整树导入、批量文件导入，zip / 文件导出。 */
export interface VfsIoService {
    /** 整棵替换目标目录为 ZIP 内容；目标目录下已有文件且未确认覆盖时返回 needs-confirm，不执行。 */
    importZip(p: { bytes: Uint8Array; targetPath: string; overwriteConfirmed?: boolean }): Promise<Result<VfsImportOutcome, AppError>>;
    /** 整棵替换目标目录为角色卡解析出的文件树；目标目录下已有文件且未确认覆盖时返回 needs-confirm，不执行。 */
    importCharacterCard(p: { bytes: Uint8Array; targetPath: string; overwriteConfirmed?: boolean }): Promise<Result<VfsImportOutcome, AppError>>;
    /** 批量新增或覆盖文件与目录；未确认覆盖且存在冲突时返回 needs-confirm。 */
    importFiles(p: { targetDir: string; entries: readonly VfsImportFileEntry[]; overwriteConfirmed: boolean }): Promise<Result<VfsImportFilesOutcome, AppError>>;
    /** 导出选中路径为 ZIP 字节（条目名相对 baseDirectory）。 */
    exportZip(p: { baseDirectory: string; paths: readonly string[] }): Promise<Result<Uint8Array, AppError>>;
    /** 导出选中路径的文件正文与目录清单。 */
    exportFiles(p: { paths: readonly string[] }): Promise<Result<VfsExportedFiles, AppError>>;
}
