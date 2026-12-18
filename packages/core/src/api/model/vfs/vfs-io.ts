/**
 * VFS 导入导出对外数据契约（`@novel-master/core/model/vfs` 与 `@novel-master/core/service/vfs` 转出）。
 *
 * @module api/model/vfs/vfs-io
 */

/** 导入完成汇总：导入已执行，written 是写入的文件数。 */
export type VfsImportSummary = { readonly status: "applied"; readonly written: number };

/** 需要覆盖确认：目标目录下已有文件，整棵替换会把它们删掉，导入未执行；conflicts 是这些文件的绝对路径。 */
export type VfsImportNeedsConfirm = { readonly status: "needs-confirm"; readonly conflicts: readonly string[] };

/** 整树导入的结果：已执行，或等调用方确认覆盖后再带 overwriteConfirmed 重试。 */
export type VfsImportOutcome = VfsImportSummary | VfsImportNeedsConfirm;

/** 导入目标的前置检查结果：规范化后的目标目录绝对路径，以及它下面已存在的文件绝对路径（最多 50 条，供覆盖确认用）。 */
export type VfsImportTarget = { readonly targetPath: string; readonly conflicts: readonly string[] };

/** 导入条目：带原始字节的文件或显式目录；路径相对目标目录。 */
export type VfsImportFileEntry =
    | { readonly relativePath: string; readonly kind: "file"; readonly bytes: Uint8Array }
    | { readonly relativePath: string; readonly kind: "directory" };

/** 批量导入结果：完成（写入路径与跳过的二进制）或覆盖确认冲突。 */
export type VfsImportFilesOutcome =
    | { readonly kind: "done"; readonly written: readonly string[]; readonly skippedBinary: readonly string[] }
    | { readonly kind: "needs-confirm"; readonly conflicts: readonly string[] };

/** 导出结果里的单个文件项：绝对路径、相对基准的相对路径与正文。 */
export type VfsIoExportedFile = { readonly path: string; readonly relativePath: string; readonly content: string };

/** 导出结果：文件项清单与目录绝对路径清单。 */
export type VfsExportedFiles = {
    readonly files: readonly VfsIoExportedFile[];
    readonly directoryPaths: readonly string[];
};

/** 批量写文件结果：已写入路径与未覆盖时发现的冲突路径。 */
export type VfsWriteFilesOutcome = { readonly written: readonly string[]; readonly conflicts: readonly string[] };
