/**
 * VFS 服务出口（`@novel-master/core/service/vfs`）：文件树服务 VfsService、导入导出服务 VfsIoPort、文件历史绑定面，以及它们用到的数据类型。
 * 纯数据契约走 `@novel-master/core/model/vfs`；runtime 装配（服务 / 管理器 / 仓储）是登记表行，走 `@novel-master/core/registry`。
 *
 * @module api/service/vfs
 */
export type { VfsReadResult, VfsGrepMatch, VfsGrepOptions } from "@/api/model/vfs/vfs-reading.js";
// 文件历史绑定面（repo-as-parameter 规则二归位：自 api/model/vfs 迁入 port，实现 FileHistoryView 与消费方都在服务侧）。
export type { VfsFileHistoryBound } from "./port/file-history.port.js";
export type {
    VfsIoPort,
    VfsImportFormat,
    VfsImportRequest,
    VfsImportOutcome,
    VfsExportRequest,
    BatchIngestRawEntry,
    BatchApplyReport,
    BatchExportSkip,
    BatchIngestWriter,
    ZipArchiveCheckDepth,
    VfsZipImportOutcome,
} from "./port/vfs-io.port.js";
export type { VfsService } from "./port/vfs.port.js";
export type { VfsMetaService } from "./port/vfs-meta.port.js";
