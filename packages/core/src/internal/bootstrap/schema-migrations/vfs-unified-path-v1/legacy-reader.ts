/**
 * `vfs-unified-path-v1` 的读旧表段：步骤 1 前置断言与基线计数、
 * 步骤 2 版本重编号映射 rev_map（含路径统一映射与孤儿清洗）。
 *
 * rev_map 形态：`entry_id → (old_version → { oldVersion, newVersion, path })`。
 * 悬空 head 补头与锚点反解都查它；`existingRevisions` 是旧版本存在集
 * （步骤 5 区分「悬空指针」与「孤儿已丢弃」用）。
 *
 * @module bootstrap/schema-migrations/vfs-unified-path-v1/legacy-reader
 */

import { assert } from "@/api/common/assert.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { SqlValue } from "@/internal/infra/tdbc/types.js";
import { SqlTemplateParser } from "@/internal/infra/sql-template/index.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/template-helper.js";
import { VfsUnifiedPathMigrationSql } from "@/internal/generated/migration/vfs_unified_path_migration.mapper.generated.js";
import { LegacyPathMapping } from "./legacy-path-mapping.js";
import { CREATE_REV_MAP_TABLE_SQL } from "./migration-ddl.js";
import type { MigrationStats } from "./migration-stats.js";

export interface RevisionMapResult {
    readonly map: Map<number, Map<number, { readonly oldVersion: number; readonly newVersion: number; readonly path: string }>>;
    readonly existingRevisions: Set<string>;
    /** 孤儿保留版的 `${entryId}:${oldVersion}` 集合——payload 反解按各指针自身快照（M3-18）。 */
    readonly orphanKeys: Set<string>;
}

export interface LegacyBaseline {
    readonly stats: MigrationStats;
    readonly revMap: RevisionMapResult;
}

export const LegacyReader = {
    /** 步骤 1 + 步骤 2：前置断言 → 基线计数 → rev_map 构建。 */
    // nm-style: keep-public — spec §6.1 步骤 1+2 的独立 IO 管线阶段，index.ts 编排层单点调用是架构分层（十二步各自成文件），不是可内联的薄包装。
    async read(tx: TdbcConnection, parser: SqlTemplateParser, stats: MigrationStats): Promise<LegacyBaseline> {
        // 步骤 1：content 死列必须全空（explore-store 实测前提；非 0 说明存在未知写入
        // 路径，fail-fast 停在旧状态——这是迁移体唯一的无条件 fail-fast 数据面）。
        const contentResidue = await LegacyReader.countBy(tx, parser, VfsUnifiedPathMigrationSql.countEntryContentResidue);
        assert(contentResidue === 0, `[步骤1] vfs_entry.content 死列存在 ${contentResidue} 行非 NULL 残留（未知写入路径，fail-fast）`);
        for (const row of await TdbcTemplate.query<{ kind: string; n: number }>(tx, parser, VfsUnifiedPathMigrationSql.countEntryRowsByKind, {})) {
            if (row.kind === "file") stats.oldFileRows = Number(row.n);
            if (row.kind === "directory") stats.oldDirectoryRows = Number(row.n);
        }
        stats.oldRevisionRows = await LegacyReader.countBy(tx, parser, VfsUnifiedPathMigrationSql.countRevisionRows);

        // 步骤 2：rev_map（版本重编号 + 路径统一映射 + 孤儿清洗）。
        const revMap = await LegacyReader.buildRevisionMap(tx, parser, stats);
        return { stats, revMap };
    },

    /** chat_session 的 id → project_id 全量（补 pid 与拼会话根用，多处以同值复用）。 */
    async sessionProjects(tx: TdbcConnection, parser: SqlTemplateParser): Promise<Map<string, string>> {
        const rows = await TdbcTemplate.query<{ id: SqlValue; projectId: SqlValue }>(tx, parser, VfsUnifiedPathMigrationSql.listSessionProjects, {});
        return new Map(rows.map((row) => [String(row.id), String(row.projectId)]));
    },

    async countBy(tx: TdbcConnection, parser: SqlTemplateParser, template: string, params: Record<string, unknown> = {}): Promise<number> {
        const rows = await TdbcTemplate.query<{ n: number }>(tx, parser, template, params);
        return Number(rows[0]?.n ?? 0);
    },

    /**
     * 版本重编号映射：在册版本按 `ORDER BY mtime_ms, entry_id, version` 时间序发全局号；
     * 孤儿版本（entry 已删）两类同口径清洗——有指针引用的按快照换算 path 保留、
     * 其余（无指针 / 快照 NULL / 锚点会话行已删）丢弃并分项计数。
     */
    // nm-style: keep-public — 步骤 2 的独立 IO 管线（rev_map 时间序发号 + 孤儿三类清洗状态机），read 主链的单点委托是管线分层，不是可内联的薄包装。
    async buildRevisionMap(tx: TdbcConnection, parser: SqlTemplateParser, stats: MigrationStats): Promise<RevisionMapResult> {
        await TdbcTemplate.execute(tx, parser, CREATE_REV_MAP_TABLE_SQL, {});
        const map: RevisionMapResult["map"] = new Map();
        const existingRevisions = new Set<string>();
        const orphanKeys = new Set<string>();
        const sessionProjects = await LegacyReader.sessionProjects(tx, parser);

        // ① 在册版本（entry 行在）：path 按域映射换算成统一目标路径。
        const live = await TdbcTemplate.query<{ entryId: number; version: number; mtimeMs: number; scopeKey: string; domainPath: string }>(tx, parser, VfsUnifiedPathMigrationSql.listLiveRevisionsForMap, {});
        const pending: Array<{ entryId: number; oldVersion: number; mtimeMs: number; path: string }> = live.map((row) => ({
            entryId: Number(row.entryId),
            oldVersion: Number(row.version),
            mtimeMs: Number(row.mtimeMs),
            path: LegacyPathMapping.map(String(row.scopeKey), String(row.domainPath)),
        }));
        for (const row of live) existingRevisions.add(`${Number(row.entryId)}:${Number(row.version)}`);

        // ② 孤儿版本：指针行按 (session_id, message_id) 定序取第一条快照入选（M3-18：
        // 多锚点不同快照时定序依据与入选条目记日志；检查点 payload 反解按各指针自身的
        // 快照换算、不依赖 rev_map.path 单值）。
        const orphans = await TdbcTemplate.query<{ entryId: number; version: number; mtimeMs: number }>(tx, parser, VfsUnifiedPathMigrationSql.listOrphanRevisions, {});
        const orphanIds = new Set<string>();
        for (const row of orphans) {
            const key = `${Number(row.entryId)}:${Number(row.version)}`;
            orphanIds.add(key);
            orphanKeys.add(key);
            existingRevisions.add(key);
        }
        const orphanSnapshot = new Map<string, { sessionRoot: string | null; snapshot: string | null; sessionGone: boolean }>();
        const pointers = await TdbcTemplate.query<{ entryId: number; version: number; snapshot: string | null; sessionId: string }>(tx, parser, VfsUnifiedPathMigrationSql.listOrphanPointersOrdered, {});
        for (const row of pointers) {
            const key = `${Number(row.entryId)}:${Number(row.version)}`;
            if (!orphanIds.has(key)) continue;
            const sid = String(row.sessionId);
            const pid = sessionProjects.get(sid);
            if (pid == null) {
                // 锚点会话行已删（chat_session JOIN 不中）→ 补不出 pid 与路径（S-10 可剔除类）。
                orphanSnapshot.set(key, { sessionRoot: null, snapshot: null, sessionGone: true });
                continue;
            }
            const sessionRoot = LegacyPathMapping.map(`session:${pid}:${sid}`, "");
            const found = orphanSnapshot.get(key);
            if (found != null) {
                if (found.snapshot != null && row.snapshot != null && String(row.snapshot) !== found.snapshot) stats.orphanSnapshotConflicts += 1;
                continue;
            }
            orphanSnapshot.set(key, { sessionRoot, snapshot: row.snapshot == null ? null : String(row.snapshot), sessionGone: false });
        }
        for (const row of orphans) {
            const key = `${Number(row.entryId)}:${Number(row.version)}`;
            const found = orphanSnapshot.get(key);
            if (found == null) {
                stats.orphanDroppedNoPointer += 1;
                continue;
            }
            if (found.sessionGone) {
                stats.orphanDroppedSessionGone += 1;
                continue;
            }
            if (found.snapshot == null) {
                stats.orphanDroppedNullSnapshot += 1;
                continue;
            }
            // 快照是会话域内相对路径（/大纲.md、/tmp/x）——挂到该会话 workplace 根
            //（含 /tmp → workplace/tmp 换算）：快照去前导 / 后拼接。
            const snapshotRel = found.snapshot.replace(/^\//, "");
            pending.push({
                entryId: Number(row.entryId),
                oldVersion: Number(row.version),
                mtimeMs: Number(row.mtimeMs),
                path: `${found.sessionRoot!}/${snapshotRel}`,
            });
        }

        // ③ 合并按时间序发全局号（在册与孤儿保留版一起参与，语义 = 全库版本历史时序）。
        pending.sort((a, b) => a.mtimeMs - b.mtimeMs || a.entryId - b.entryId || a.oldVersion - b.oldVersion);
        const rows: Array<readonly unknown[]> = [];
        let nextVersion = 1;
        for (const item of pending) {
            const entry: { oldVersion: number; newVersion: number; path: string } = { oldVersion: item.oldVersion, newVersion: nextVersion++, path: item.path };
            if (!map.has(item.entryId)) map.set(item.entryId, new Map());
            map.get(item.entryId)!.set(item.oldVersion, entry);
            rows.push([item.entryId, item.oldVersion, entry.newVersion, entry.path]);
        }
        stats.revMapRows = rows.length;
        await TdbcTemplate.insertMultiValues(tx, parser, VfsUnifiedPathMigrationSql.insertRevMapRows, rows);
        return { map, existingRevisions, orphanKeys };
    },
} as const;
