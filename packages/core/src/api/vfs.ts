export type { VfsListEntry } from "../internal/domain/model/vfs/vfs-list-entry.js";
// 统一路径模型：VfsScope / LogicalPath / ScopedVfsService / PhysicalVfsService /
// VfsServiceFactory 随 vfs-path-mapper 退役（变更点 11/12）；两端改用单树
// DefaultVfsService + 全部绝对路径（runtime 装配归各端 surface Step）。
export { DefaultVfsService } from "./service/vfs/impl/vfs.service.js";
export { RevisionAwareVfsService } from "../internal/domain/manager/vfs/revision-aware.manager.js";
// 文件历史（变更点 36）：按 path 的版本序列查询与单文件还原，两端接口（desktop
// IPC / mobile service 层）统一消费入口。
export { FileHistory } from "../internal/domain/manager/vfs/file-history.manager.js";
export type { FileHistoryEntry } from "../internal/domain/manager/vfs/file-history.manager.js";
// 归属例外（check-public-ownership）：角色卡经 VFS 导入，上限常量留本门面。
export { CHARACTER_CARD_MAX_INPUT_BYTES } from "../internal/domain/model/character-card/character-card-limits.js";
export { UserVfsTurnOps } from "./service/vfs/impl/build-user-vfs-turn-op.service.js";
export { VfsZipBuild } from "../internal/domain/component/zip/vfs-zip-build.js";
export { VfsZipParse } from "../internal/domain/component/zip/vfs-zip-parse.js";
export { VfsZipPath } from "../internal/domain/component/zip/vfs-zip-path.js";
export { VfsZipArchive } from "../internal/domain/component/zip/vfs-zip-archive.js";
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
} from "../internal/domain/repo/vfs/port/vfs-io.port.js";
export type { VfsService, VfsReadResult } from "../internal/domain/model/vfs/vfs-service.js";
// entry 仓库 + 统一 IO 服务出口：两端 runtime 的单树装配入口（VfsServiceFactory
// 退役后 desktop/mobile 自行 new 这两件；VfsServiceFactory.createIo 的装配口径
// ——repo 自建 + sessionKkv 注入——由各端 runtime 承接）。
export { SqliteVfsEntryRepository } from "../internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
// 单树实现宿主（阶段二对外别名）：DefaultVfsService 门面收缩到 8 个应用方法后
// 不再满足 RevisionAware 包装要求的完整 VfsService；两端 runtime 的单树装配
// 改 new VfsManager(repo) 作 RevisionAware 的内层（实现类唯一公开构造面，
// 值出口与 RevisionAwareVfsService 同款）。
export { VfsManager } from "../internal/domain/manager/vfs/vfs.manager.js";
export { DefaultVfsIoService } from "./service/vfs/impl/vfs-io.service.js";
// 路径族单源：业务根合成与归属反推收进 `VfsRoots`（编号 ↔ 路径的唯一来源）；
// 父目录公式收进 `@novel-master/core/common` 的 `Path.dirname`（ParentDir 已删）；
// basename / normalize / 改挂目录等纯字符串原语同在 `Path`。
export { VfsRoots } from "../internal/domain/component/vfs/vfs-roots.js";
export { VfsEntryOps } from "../internal/domain/component/vfs/vfs-entry-ops.js";
export { VfsMove } from "../internal/domain/component/vfs/vfs-move.js";
export { UserVfsSaveBaseline } from "../internal/domain/manager/vfs/read-user-vfs-save-baseline.manager.js";
export { VfsErrorForUser } from "../internal/domain/component/vfs/format-vfs-error-for-user.js";
export { EntryNameValidator } from "../internal/domain/component/vfs/validate-entry-name.js";
