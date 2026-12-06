export type { VfsEntry, VfsEntryKind } from "../domain/model/vfs/vfs-entry.js";
export type { VfsListEntry } from "../domain/model/vfs/vfs-list-entry.js";
// 统一路径模型：VfsScope / LogicalPath / ScopedVfsService / PhysicalVfsService /
// VfsServiceFactory 随 vfs-path-mapper 退役（变更点 11/12）；两端改用单树
// DefaultVfsService + 全部绝对路径（runtime 装配归各端 surface Step）。
export { DefaultVfsService } from "../service/vfs/impl/vfs.service.js";
export { RevisionAwareVfsService } from "../service/vfs/impl/revision-aware-vfs.service.js";
// 文件历史（变更点 36）：按 path 的版本序列查询与单文件还原，两端接口（desktop
// IPC / mobile service 层）统一消费入口。
export { FileHistory } from "../domain/manager/vfs/file-history.manager.js";
export type { FileHistoryEntry } from "../domain/manager/vfs/file-history.manager.js";
// 归属例外（check-public-ownership）：角色卡经 VFS 导入，上限常量留本门面。
export { CHARACTER_CARD_MAX_INPUT_BYTES } from "../domain/model/character-card/character-card-limits.js";
export { UserVfsTurnOps } from "../service/vfs/impl/build-user-vfs-turn-op.service.js";
export { VfsZipBuild } from "../domain/component/zip/vfs-zip-build.js";
export { VfsZipParse } from "../domain/component/zip/vfs-zip-parse.js";
export { VfsZipPath } from "../domain/component/zip/vfs-zip-path.js";
export { VfsZipArchive } from "../domain/component/zip/vfs-zip-archive.js";
export type {
    VfsIoService,
    VfsImportFormat,
    VfsImportRequest,
    VfsImportOutcome,
    VfsExportRequest,
    VfsExportZipOfPathsRequest,
    BatchIngestRawEntry,
    BatchIngestPlanEntry,
    BatchIngestPlan,
    BatchConflict,
    BatchApplyReport,
    BatchApplyOptions,
    BatchExportPlan,
    BatchExportSkip,
    BatchIngestWriter,
} from "../domain/repo/vfs/port/vfs-io.port.js";
export { VfsBatchPath } from "../domain/component/vfs/vfs-batch-path.js";
export type {
    VfsService,
    VfsReadResult,
    VfsGrepMatch,
    VfsContentSize,
} from "../domain/model/vfs/vfs-service.js";
// revision 仓库出口：checkpoint / 回滚 / VFS 服务层等装配同 conn 单实例时
// 构造（read 计数通道与 hydrate 链已随 E1 清理版退役，v1.5.40 同批）。
export { SqliteVfsRevisionRepository } from "../domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
export type { VfsRevisionRepository } from "../domain/repo/vfs/port/vfs-revision.port.js";
// entry 仓库 + 统一 IO 服务出口：两端 runtime 的单树装配入口（VfsServiceFactory
// 退役后 desktop/mobile 自行 new 这两件；VfsServiceFactory.createIo 的装配口径
// ——repo 自建 + sessionKkv 注入——由各端 runtime 承接）。
export { SqliteVfsEntryRepository } from "../domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
export { DefaultVfsIoService } from "../service/vfs/impl/vfs-io.service.js";
// 路径族单源：业务根合成与归属反推收进 `VfsRoots`（编号 ↔ 路径的唯一来源）；
// 父目录公式收进 `@novel-master/core/common` 的 `Path.dirname`（ParentDir 已删）；
// basename / normalize / 改挂目录等纯字符串原语同在 `Path`。
export { VfsRoots } from "../domain/component/vfs/vfs-roots.js";
export { VfsEntryOps } from "../domain/component/vfs/vfs-entry-ops.js";
export { VfsMove } from "../domain/component/vfs/vfs-move.js";
export { VfsCopy } from "../domain/component/vfs/vfs-copy.js";
export type { CopyVfsPathOptions } from "../domain/component/vfs/vfs-copy.js";
export { VfsTreeCopy } from "../domain/manager/vfs/vfs-tree-copy.manager.js";
export { UserVfsSaveMapping } from "../domain/component/vfs/user-vfs-save-mapping.js";
export { UserVfsActionXml } from "../domain/component/vfs/user-vfs-action-xml.js";
export { UserVfsSaveBaseline } from "../domain/manager/vfs/read-user-vfs-save-baseline.manager.js";
export { VfsErrorForUser } from "../domain/component/vfs/format-vfs-error-for-user.js";
export { EntryNameValidator } from "../domain/component/vfs/validate-entry-name.js";
export { ActionXmlToolUses } from "../domain/component/vfs/action-xml-to-tool-uses.js";
export type { DerivedToolUseInput } from "../domain/component/vfs/action-xml-to-tool-uses.js";
