/**
 * VFS 域数据契约出口（`@novel-master/core/model/vfs`）：列表项 / 文件历史
 * 形态、统一路径族与角色卡导入上限（layer-exports-plan §3.2 vfs 行 mdl 段）。
 * 服务端口与 entry 零件走 `@novel-master/core/service/vfs`；runtime 装配走
 * `@novel-master/core/registry`。
 *
 * @module api/model/vfs
 */

export type { VfsListEntry } from "./vfs-list-entry.js";
export type { FileHistoryEntry } from "./file-history-entry.js";
export type { ZipArchiveCheckDepth } from "./zip-archive.js";
export type { VfsZipImportOutcome } from "./vfs-zip-import-outcome.js";
// 文件历史绑定面（原 VfsRuntimeFactory.createFileHistory 的返回形；登记表 fileHistory 行用此形）。
export type { VfsFileHistoryBound } from "./vfs-file-history-bound.js";
// 归属例外（check-public-ownership）：角色卡经 VFS 导入，上限常量随 VFS 门面。
export { CHARACTER_CARD_MAX_INPUT_BYTES } from "./character-card-limits.js";
// 路径族单源：业务根合成与归属反推收进 `VfsRoots`（编号 ↔ 路径的唯一来源）；
// 父目录公式收进 `@novel-master/core/common` 的 `Path.dirname`（ParentDir 已删）；
// basename / normalize / 改挂目录等纯字符串原语同在 `Path`。
export { VfsRoots } from "./vfs-roots.js";
