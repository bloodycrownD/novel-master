/**
 * VFS entry model: persisted path row shape.
 *
 * 统一路径模型：`path` 即对外绝对路径、全树唯一，path 就是身份；
 * `entryId` 是内部行号，仅仓储层内部使用，不再被检查点 / 历史引用。
 * 无 `scopeKey` 维度与 `storageKind` / `externalUri` 字段。
 * `version` 字段语义上就是 head 版本（对应 DB 的 `head_version` 列）：新写入 UUID 字符串，
 * 存量老行保留原整数（读侧 String 化），无版本为 null（不再用 0 作哨兵）。
 * 条目规则只保存列原文 `ruleJson`（对应 `rule_json` 列），不在这里解析；含义与校验归规则管理器。
 *
 * @module domain/model/vfs/vfs-entry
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
    /** 正文 blob 指纹（行上的 content_hash 列）；目录行无正文为 null。 */
    readonly contentHash: string | null;
    /** 当前 head 版本（对应 DB 的 `head_version` 列；UUID 字符串或存量整数，无版本为 null）。 */
    readonly version: string | null;
    readonly mtimeMs: number;
    readonly entryKind: VfsEntryKind;
    /** 条目规则原文（对应 `rule_json` 列）；null 表示没设过规则，解释成默认规则归规则管理器。 */
    readonly ruleJson: string | null;
}
