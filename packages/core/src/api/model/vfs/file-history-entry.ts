import type { VfsRevisionHistoryEntry } from "@/internal/domain/model/vfs/vfs-revision.js";

/**
 * 文件历史展示条目（相邻同内容已合并；desktop / mobile DTO 与此逐字段对应）。
 */
export type FileHistoryEntry = {
    readonly version: number;
    readonly mtimeMs: number;
    readonly source: VfsRevisionHistoryEntry["source"];
    readonly status: VfsRevisionHistoryEntry["status"];
    /** 该条目组内含当前 head 版本（`resetHeadToVersion` 可把 head 拨回组内旧版本，故按区间判定）。 */
    readonly isCurrent: boolean;
};
