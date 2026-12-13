/**
 * VFS 导入导出统一服务端口（`@novel-master/core/service/vfs` 的 io 面）：能力契约
 * {@link VfsIoPort} 与逐文件写入执行器 `BatchIngestWriter` 住管理器层
 * `internal/domain/manager/vfs/vfs-io-port.manager.ts`（实现方是三个 IO 协作管理器
 * 与 DefaultVfsIoService 分支门面），纯数据住 `api/model/vfs/vfs-io-data.ts`；
 * 本文件整面转出保持既有导入路径不变（登记表 vfsIo 行与两端消费方的说明符不变）。
 *
 * @module api/service/vfs/port/vfs-io.port
 */

export type {
    VfsIoPort,
    BatchIngestWriter,
    BatchApplyWithWriterParams,
} from "@/internal/domain/manager/vfs/vfs-io-port.manager.js";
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
} from "@/api/model/vfs/vfs-io-data.js";
/** 数据类型统一自 model 转出（既有导入路径不变）。 */
export type { ZipArchiveCheckDepth } from "@/api/model/vfs/zip-archive.js";
export type { VfsZipImportOutcome } from "@/api/model/vfs/vfs-zip-import-outcome.js";
