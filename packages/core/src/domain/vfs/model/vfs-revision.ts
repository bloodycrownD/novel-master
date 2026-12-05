/**
 * Append-only VFS revision row model（统一路径与全局发号形态）。
 *
 * `version` 是全局递增主键（写入时 `SELECT MAX(version) + 1`，全库单连接 +
 * AsyncMutex 串行化写）；版本行直接记 `path`（与 vfs_entry 同一坐标系、含
 * /workplace 段）。旧 `(entryId, version)` 复合寻址与 ref_count 账本随统一
 * 路径重做退役；版本是否仍被引用由清理任务现算（当前版本 ∨ 被存活检查点
 * 锚点 record 引用，按 version 单键）。
 *
 * @module domain/vfs/model/vfs-revision
 */

/** Persisted revision lifecycle for a file path. */
export type VfsRevisionStatus = "active" | "deleted";

/**
 * 版本行来源贯通（§3.2）：写入层各通道的身份随版本行落库。
 *
 * - `agent` 智能体文件工具写入；`user` 界面编辑器 / 管理页通道；
 * - `import` ZIP / 角色卡 / 批量导入链；`rename` 改名发的同内容新版本行；
 * - `rollback` 回滚删除 targetTree 之外 live 文件发的墓碑；
 * - `restore` 单文件还原（文件历史还原入口）；`system` fork/copy 播种等系统链。
 */
export type VfsRevisionSource = "agent" | "user" | "import" | "rename" | "rollback" | "restore" | "system";

/**
 * Immutable content revision for a file path（解出正文后的完整行）。
 */
export interface VfsRevision {
    /** 全局递增版本号（全库唯一主键）。 */
    readonly version: number;
    readonly path: string;
    /** active 行的明文正文（经 ContentStore 解出）；deleted 墓碑为 null。 */
    readonly content: string | null;
    readonly status: VfsRevisionStatus;
    readonly mtimeMs: number;
    readonly source: VfsRevisionSource;
    /** 正文 blob 指纹；deleted 墓碑为 null（schema CHECK 拦 active 双空）。 */
    readonly contentHash: string | null;
}

/**
 * 文件历史序列条目（`listByPath` 行，不解正文）：version 升序即时间序
 * （全局发号按写入顺序递增）；删除墓碑参与序列、支撑「能看到什么时候被删」。
 */
export interface VfsRevisionHistoryEntry {
    readonly version: number;
    readonly status: VfsRevisionStatus;
    readonly contentHash: string | null;
    readonly mtimeMs: number;
    readonly source: VfsRevisionSource;
}
