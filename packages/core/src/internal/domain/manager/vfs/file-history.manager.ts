/**
 * 文件历史（新功能，变更点 36 / PRD `prd.md:169-171`）：按 path 的版本序列查询
 * 与单文件还原。数据面即 §3.2 的 `idx_vfs_revision_path` 查询（listByPath）。
 *
 * - `listHistory` 返回版本序列（version / mtime_ms / source / status 删除标记 /
 *   是否当前版本标记）；删除墓碑参与序列（PRD `prd.md:153`「能看到什么时候被删」）
 *   但不参与相邻同内容合并；消息维度不落库，version 全局发号按写入顺序递增、
 *   升序即时间序（§3.2 拍板）。
 * - `restoreToVersion` = 读所选版本内容走一次普通写入（`source='restore'`），
 *   消息不动、历史追加一条 restore 记录、只改该文件；同文也发新版本（不走短路）。
 *   对墓碑版本的还原拍板为「恢复」而非报错（PRD `prd.md:153`，全局 / 项目层无
 *   检查点、文件历史是这类文件的唯一恢复入口）：实现取墓碑前最近一个 active
 *   版本的内容走 restore 写入——entry 行已被硬删时由写链的 `existing == null`
 *   分支按路径原位复活（ParentDirs.ensure + insertAtVersion，与 reviveEntryAtVersion
 *   同终态：head 直接推进到 restore 新号，无需两步）。
 *
 * @module domain/manager/vfs/file-history
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { Path } from "@/api/common/path.js";
import { Maintenance } from "@/internal/infra/task-scheduler/maintenance-registry.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { TdbcTransaction } from "@/internal/infra/tdbc/logic/transaction-helper.js";
import { SqliteVfsEntryRepository } from "../../repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "../../repo/vfs/impl/sqlite-vfs-revision.repository.js";
import type { VfsRevisionHistoryEntry } from "../../model/vfs/vfs-revision.js";
import { WriteWithRevision } from "./write-with-revision.manager.js";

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

export const FileHistory = {
    /**
   * 按路径列文件历史（三层同构：全局 / 项目 / 会话路径同一入口）。
   *
   * entry 行已被硬删（文件已删除）时历史仍可查——这是「恢复已删除文件」入口
   * 的前置；路径无任何版本行时返回空序列（界面按空态呈现，不报错）。
   */
    async listHistory(conn: TdbcConnection, path: string): Promise<Result<readonly FileHistoryEntry[], AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const found = await new SqliteVfsEntryRepository(conn).findByPath(resolved.value);
        if (!found.ok) return Result.err(found.error);
        // 目录行 head_version 恒 0、已删文件无 entry 行 → 全序列无当前条目。
        const headVersion = found.value?.entryKind === "file" ? found.value.version : 0;
        const rows = await new SqliteVfsRevisionRepository(conn).listByPath(resolved.value);
        // 相邻同内容合并（PRD `prd.md:169`）：active 且 content_hash 相同的相邻条目
        // 并成一组，组代表保留**最新**版本——version-cleanup 从最旧收无引用版本，
        // 条目指向组内最新才不会落在已清理的行上（T-FH3 回归锁）；墓碑不参与合并
        // （删除总是一条独立记录）。isCurrent 按组版本区间判定（`resetHeadToVersion`
        // 可把 head 拨回组内旧版本号）。
        const groups: { readonly first: number; readonly last: number; readonly row: VfsRevisionHistoryEntry }[] = [];
        for (const row of rows) {
            const prev = groups.at(-1);
            if (prev != null && row.status === "active" && prev.row.status === "active" && row.contentHash != null && row.contentHash === prev.row.contentHash) {
                groups[groups.length - 1] = { first: prev.first, last: row.version, row };
                continue;
            }
            groups.push({ first: row.version, last: row.version, row });
        }
        return Result.ok(groups.map((group) => ({ version: group.row.version, mtimeMs: group.row.mtimeMs, source: group.row.source, status: group.row.status, isCurrent: headVersion >= group.first && headVersion <= group.last })));
    },

    /**
   * 单文件还原：把所选版本的内容作为一次新写入落盘（`source='restore'`），
   * 返回还原产生的新 head 版本号。所选版本为删除墓碑时恢复「删除前最近的内容」。
   */
    async restoreToVersion(conn: TdbcConnection, path: string, version: number): Promise<Result<{ restoredVersion: number }, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        // 回调内唯一写点是链尾的 WriteWithRevision.write，其域失败走返回值、无
        // 「检查后写他人」链条——失败直接传 Result，不需要抛错回滚通道。
        const restored = await TdbcTransaction.runInTransactionOrConn(conn, async (tx) => {
            const entryRepo = new SqliteVfsEntryRepository(tx);
            const revisionRepo = new SqliteVfsRevisionRepository(tx);
            const selected = await revisionRepo.findByPathAndVersion(normalized, version);
            if (!selected.ok) return Result.err(selected.error);
            if (selected.value == null) {
                return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized, detail: `file history version not found: ${normalized}@${version}` }));
            }
            let content = selected.value.content;
            if (selected.value.status === "deleted") {
                // 墓碑无内容可还原：取墓碑前最近一个 active 版本（PRD prd.md:153 的「恢复已删除的文件」）。
                const rows = await revisionRepo.listByPath(normalized);
                const prev = rows.filter((row) => row.version < version && row.status === "active").at(-1);
                if (prev == null) {
                    return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized, detail: `no active revision before tombstone to restore: ${normalized}@${version}` }));
                }
                const active = await revisionRepo.findByPathAndVersion(normalized, prev.version);
                if (!active.ok) return Result.err(active.error);
                content = active.value?.content ?? null;
            }
            if (content == null) {
                return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized, detail: `revision content unavailable: ${normalized}@${version}` }));
            }
            const written = await WriteWithRevision.write({ entryRepo, revisionRepo, path: normalized, content, source: "restore", skipSameContentShortcircuit: true });
            if (!written.ok) return Result.err(written.error);
            return Result.ok(written.value.version);
        });
        if (!restored.ok) return Result.err(restored.error);
        // restore 是走共享写入原语的链（§3.5 安排点①）：提交后安排 blob-gc 与
        // version-cleanup（restore 发的新版本即时成为 head、被挤出的旧 head 交清理现算）。
        Maintenance.schedule(conn, "blob-gc", "version-cleanup");
        return Result.ok({ restoredVersion: restored.value });
    },
} as const;
