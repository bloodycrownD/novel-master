/**
 * Append-only VFS revision row model（统一路径 + `(path, version)` 复合主键形态）。
 *
 * `version` 新写入为 UUID 字符串，存量老行保留原整数（读侧统一归一化成 string）；
 * 主键是 `(path, version)`，同一版本号可跨路径重复（会话分叉 / 复制沿用原版本号，
 * 消息快照无需换号重算哈希）。版本行的创建顺序用隐式 rowid 表示（读出的 `seq`），
 * 排序、reset 截断都按创建序，不按版本号比大小。
 *
 * @module domain/model/vfs/vfs-revision
 */

/** Persisted revision lifecycle for a file path. */
export type VfsRevisionStatus = "active" | "deleted";

/**
 * 谁改的：版本行来源只有用户与智能体两种。
 */
export type VfsRevisionSource = "user" | "agent";

/**
 * Immutable content revision for a file path（版本行上的事实，不解正文）。
 */
export interface VfsRevision {
    /** 版本号（新写入 UUID 字符串；存量整数读侧 String 化）。 */
    readonly version: string;
    readonly path: string;
    readonly status: VfsRevisionStatus;
    readonly mtimeMs: number;
    readonly source: VfsRevisionSource;
    /** 正文 blob 指纹；deleted 墓碑为 null（schema CHECK 拦 active 双空）。 */
    readonly contentHash: string | null;
    /** 创建序（行号 rowid）；版本历史排序 / reset 按它截断，不拿 version 比大小。 */
    readonly seq: number;
}

/**
 * 文件历史序列条目（`listByPath` 行，不解正文）：按创建序（rowid）排列即时间序；
 * 删除墓碑参与序列、支撑「能看到什么时候被删」。
 */
export interface VfsRevisionHistoryEntry {
    readonly version: string;
    readonly status: VfsRevisionStatus;
    readonly contentHash: string | null;
    readonly mtimeMs: number;
    readonly source: VfsRevisionSource;
}
