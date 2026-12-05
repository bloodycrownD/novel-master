/**
 * VFS entry model: persisted path row shape.
 *
 * 统一路径模型：`path` 即对外绝对路径、全树唯一，path 就是身份（变更点 12 /
 * M3-15）；`entryId` 是内部行号，仅仓储层内部使用，不再被检查点 / 历史引用。
 * 旧的 `scopeKey` 维度与 `storageKind`（恒 inline）/ `externalUri`（恒 NULL）
 * 已退役。`version` 字段语义上就是 head 版本（对应 DB 的 `head_version` 列）。
 *
 * @module domain/vfs/model/vfs-entry
 */

/** Persisted vfs_entry row kind. */
export type VfsEntryKind = "file" | "directory";

/**
 * A single VFS entry as stored in SQLite.
 */
export interface VfsEntry {
    /** 内部行号（AUTOINCREMENT）；rename / 复活后变化，仅仓储层内部使用。 */
    readonly entryId: number;
    /** 全树唯一的对外绝对路径，如 `/projects/{pid}/sessions/{sid}/workplace/大纲.md`。 */
    readonly path: string;
    readonly content: string;
    /** 当前 head 版本（对应 DB 的 `head_version` 列）。 */
    readonly version: number;
    readonly mtimeMs: number;
    readonly entryKind: VfsEntryKind;
}
