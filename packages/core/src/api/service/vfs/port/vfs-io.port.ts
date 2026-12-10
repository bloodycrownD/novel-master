/**
 * VFS 导入导出统一服务端口（`@novel-master/core/service/vfs` 的 io 面）：声明
 * 本体按 nm-code-style §6.1 住 `internal/domain/model/vfs/vfs-io-service.ts`
 * （manager 协作对象以 Pick 切片注入消费，被低层消费的能力契约留 model 层），
 * 本文件整面转出保持既有导入路径不变（usage-stats.port 的「model 单源 + port
 * 转出」同款先例）。
 *
 * @module api/service/vfs/port/vfs-io.port
 */

export type {
    VfsImportFormat,
    VfsImportRequest,
    VfsImportOutcome,
    VfsExportRequest,
    VfsExportZipOfPathsRequest,
    BatchIngestRawEntry,
    BatchIngestPlanEntry,
    BatchConflict,
    BatchApplyReport,
    BatchIngestPlan,
    BatchExportPlan,
    BatchExportSkip,
    BatchApplyOptions,
    BatchApplyWithWriterParams,
    BatchIngestWriter,
    VfsIoService,
} from "@/internal/domain/model/vfs/vfs-io-service.js";
/** 数据类型统一自 model 转出（既有导入路径不变）。 */
export type { ZipArchiveCheckDepth } from "@/api/model/vfs/zip-archive.js";
export type { VfsZipImportOutcome } from "@/api/model/vfs/vfs-zip-import-outcome.js";
