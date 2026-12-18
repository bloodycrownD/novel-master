/**
 * VFS 服务出口（`@novel-master/core/service/vfs`）：文件树服务 VfsService、导入导出服务 VfsIoService、文件历史服务 VfsFileHistoryService，以及它们用到的数据类型。
 * 纯数据契约走 `@novel-master/core/model/vfs`；runtime 装配（服务 / 管理器 / 仓储）是登记表行，走 `@novel-master/core/registry`。
 *
 * @module api/service/vfs
 */
export type { VfsReadResult, VfsGrepMatch, VfsGrepOptions } from "@/api/model/vfs/vfs-reading.js";
export type { VfsImportSummary, VfsImportFileEntry, VfsImportFilesOutcome, VfsExportedFiles, VfsWriteFilesOutcome } from "@/api/model/vfs/vfs-io.js";
export type { VfsImportNeedsConfirm, VfsImportOutcome, VfsImportTarget } from "@/api/model/vfs/vfs-io.js";
// 文件历史服务端口：列出版本序列与还原到某一版。
export type { VfsFileHistoryService } from "./port/vfs-file-history.port.js";
export type { VfsIoService } from "./port/vfs-io.port.js";
export type { VfsService } from "./port/vfs.port.js";
export type { VfsMetaService } from "./port/vfs-meta.port.js";
