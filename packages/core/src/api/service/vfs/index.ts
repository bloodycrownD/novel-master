/**
 * VFS 服务出口（`@novel-master/core/service/vfs`）：单树能力端口 / 统一 IO 端口
 * 与零件服务（layer-exports-plan §3.2 vfs 行 svc + H1 §4-94~99 归位后）。
 * 能力契约 VfsPort / VfsIoPort / BatchIngestWriter 声明本体住管理器层
 * （internal/domain/manager/vfs），本出口整面转出保持既有导入路径不变；
 * 带依赖零件（保存基线 / entry 操作 / 移动）经登记表 `vfsParts` 行的实例逐字
 * 转调，本体不再从出口转出；条目名校验 / 错误文案 / zip 路径 / zip 归档纯零件
 * 已收回 internal/domain/component/vfs（EntryNameValidator / VfsErrorForUser 经
 * vfsParts 行扩员暴露，VfsZipPath / VfsZipArchive 为 R3 编排内部使用不再暴露）。
 * 纯数据契约走 `@novel-master/core/model/vfs`；runtime 装配（树服务 / 管理器 /
 * 仓储 / IO 实例 / 文件历史 / 零件服务）是登记表行，走 `@novel-master/core/registry`。
 *
 * @module api/service/vfs
 */

export type { VfsPort } from "@/internal/domain/manager/vfs/vfs.manager.js";
export type { VfsReadResult, VfsGrepMatch, VfsGrepOptions, VfsListPortOptions } from "@/api/model/vfs/vfs-reading.js";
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
export type { VfsPartsService } from "./port/vfs-parts.port.js";
