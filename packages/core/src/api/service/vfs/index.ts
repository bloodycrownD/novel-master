/**
 * VFS 服务出口（`@novel-master/core/service/vfs`）：单树服务 / 统一 IO 端口
 * 与零件服务（layer-exports-plan §3.2 vfs 行 svc + H1 §4-94~99 归位后）。
 * 带依赖零件（保存基线 / entry 操作 / 移动）经 VfsParts 单例逐字转调，本体
 * 不再从出口转出；条目名校验 / 错误文案 / zip 路径 / zip 归档纯零件已收回
 * internal/domain/component/vfs（EntryNameValidator / VfsErrorForUser 经
 * VfsParts 扩员暴露，VfsZipPath / VfsZipArchive 为 R3 编排内部使用不再暴露）。
 * 数据契约走 `@novel-master/core/model/vfs`；runtime 装配（树服务 / 管理器 /
 * 仓储 / IO 实例 / 文件历史）是登记表行，走 `@novel-master/core/registry`。
 *
 * @module api/service/vfs
 */

export type { VfsService, VfsReadResult } from "@/internal/domain/model/vfs/vfs-service.js";
export type {
    VfsIoService,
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
export type { VfsPartsService } from "./port/vfs-parts.port.js";
export { VfsParts } from "./impl/vfs-parts.service.js";
