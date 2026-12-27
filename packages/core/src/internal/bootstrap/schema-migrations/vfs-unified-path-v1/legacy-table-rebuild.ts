/**
 * `vfs-unified-path-v1` 的建新表与搬数据段：步骤 3（vfs_revision）、
 * 步骤 4（vfs_entry + 索引 + blob 触发器）、步骤 5（检查点）、步骤 6（规则表）。
 *
 * 触发器时序契约（spec S-2，防两类事故）：① 搬行期间新表上不得存在触发器——先建
 * 新触发器再搬行会让每行 INSERT 对 `vfs_content_blob.ref_count` 多 +1、与旧触发器
 * 已计入的值叠加翻倍（version-cleanup 删行时 −1 撞不出零、blob 永不回收）；
 * ② 触发器重建必须晚于两表改名（SQLite ≥3.25 的 RENAME 会重新解析全部触发器体，
 * 瞬间旧表已 DROP、新表未改名，触发器体引用的 `vfs_entry` 不存在即炸）、早于
 * 步骤 7/8 的统一写入口写入。
 *
 * @module bootstrap/schema-migrations/vfs-unified-path-v1/legacy-table-rebuild
 */

import type { TdbcConnection, SqlValue } from "@/api/driver/tdbc.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { VfsUnifiedPathMigrationSql } from "@/internal/generated/migration/vfs_unified_path_migration.mapper.generated.js";
import { CheckpointPayload, type CheckpointPayloadEntry } from "@/internal/domain/component/message/checkpoint-payload-codec.js";
import { BootstrapProbeSql } from "@/internal/generated/migration/bootstrap_probe.mapper.generated.js";
import { LegacyPathMapping } from "./legacy-path-mapping.js";
import { LegacyReader, type RevisionMapResult } from "./legacy-reader.js";
import {
    ADD_CHAT_MESSAGE_CHECKPOINT_RECORD_HASH_SQL,
    CREATE_BLOB_DELETE_TRIGGER_SQL,
    CREATE_CHECKPOINT_RECORD_TABLE_SQL,
    CREATE_BLOB_INSERT_TRIGGER_SQL,
    CREATE_BLOB_UPDATE_TRIGGER_SQL,
    CREATE_DIR_RULE_NEW_TABLE_SQL,
    CREATE_ENTRY_CONTENT_HASH_INDEX_SQL,
    CREATE_ENTRY_NEW_TABLE_SQL,
    CREATE_ENTRY_PARENT_INDEX_SQL,
    CREATE_FILE_RULE_NEW_TABLE_SQL,
    CREATE_REVISION_NEW_TABLE_SQL,
    CREATE_REVISION_PATH_INDEX_SQL,
    DROP_OLD_CHECKPOINT_TABLE_SQL,
    DROP_OLD_DIR_RULE_TABLE_SQL,
    DROP_OLD_ENTRY_TABLE_SQL,
    DROP_OLD_FILE_RULE_TABLE_SQL,
    DROP_OLD_REVISION_TABLE_SQL,
    DROP_POINTER_TABLE_SQL,
    RENAME_DIR_RULE_NEW_TABLE_SQL,
    RENAME_ENTRY_NEW_TABLE_SQL,
    RENAME_FILE_RULE_NEW_TABLE_SQL,
    RENAME_REVISION_NEW_TABLE_SQL,
} from "./migration-ddl.js";
import type { MigrationStats } from "./migration-stats.js";

export interface AnchorBuildStat {
    readonly sessionId: string;
    readonly messageId: string;
    /** 该锚点的旧指针行数。 */
    readonly oldCount: number;
    /** 剔除数（悬空 / 孤儿已丢弃 / 会话行已删三类，明细在 stats）。 */
    readonly removed: number;
}

/** 单表搬行（dir / file 两组列集不同，语句与统计分开；流程同构）的入参。 */
interface RuleTableParams {
    readonly tx: TdbcConnection;
    readonly stats: MigrationStats;
    readonly kind: "dir" | "file";
}

/** 规则行路径映射（rebuildRules 按 projectIds/sessionProjects 构建的共享闭包）。 */
type RulePathMapper = (scopeKey: string, logicalPath: string) => { path: string | null; droppedBy: "project" | "session" | null };

export const LegacyTableRebuild = {
    /** 步骤 3：重建 vfs_revision（全局 PK + path 列 + idx_vfs_revision_path）。 */
    // nm-style: keep-public — spec §6.1 步骤 3 的独立 IO 管线阶段，index.ts 编排层单点调用是架构分层（十二步各自成文件），不是可内联的薄包装。
    async rebuildRevisions(tx: TdbcConnection): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        await tdbcTemplate.execute(CREATE_REVISION_NEW_TABLE_SQL, {});
        // source 统一填 'user'：存量无来源信息（spec 步骤 3）。搬行按 rev_map 保留集。
        await tdbcTemplate.execute(VfsUnifiedPathMigrationSql.copyRevisionsFromMap, {});
        // 旧 blob 触发器（挂在旧 vfs_revision 上）随 DROP 自动消失——搬行期间新表无触发器
        //（契约①），重建挪到步骤 4 两表改名都完成之后（契约②，S-2）。
        await tdbcTemplate.execute(DROP_OLD_REVISION_TABLE_SQL, {});
        await tdbcTemplate.execute(RENAME_REVISION_NEW_TABLE_SQL, {});
        await tdbcTemplate.execute(CREATE_REVISION_PATH_INDEX_SQL, {});
    },

    /** 步骤 4：重建 vfs_entry（绝对路径 + parent_path 派生 + 目录补种 + head 换新号
     * + 三条服务索引 + 三个 blob 触发器重建）。 */
    // nm-style: keep-public — spec §6.1 步骤 4 的独立 IO 管线阶段（搬行 + 目录补种 + 触发器时序契约），index.ts 编排层单点调用是架构分层，不是可内联的薄包装。
    async rebuildEntries(tx: TdbcConnection, revMap: RevisionMapResult, stats: MigrationStats): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        await tdbcTemplate.execute(CREATE_ENTRY_NEW_TABLE_SQL, {});
        const oldRows = await tdbcTemplate.query<{ entryId: number; scopeKey: string; domainPath: string; entryKind: string; contentHash: string | null; headVersion: number; mtimeMs: number }>(VfsUnifiedPathMigrationSql.listLegacyEntries, {});
        const insertRows: Array<readonly unknown[]> = [];
        const movedDirPaths = new Set<string>();
        for (const row of oldRows) {
            const mappedPath = LegacyPathMapping.map(String(row.scopeKey), String(row.domainPath));
            const isDirectory = String(row.entryKind) === "directory";
            if (isDirectory) {
                movedDirPaths.add(mappedPath);
            }
            let headVersion = 0;
            if (!isDirectory) {
                // head 换算：正常映射 → 悬空补头（该 entry 现存最大新号）→ 无历史置 0
                //（均计入差额）。目录行 head_version 一律置 0（存量 insertDirectory
                // 硬编码 1 且绝大多数无 revision 行，实测 95 目录行仅 2 行有）。
                const mapped = revMap.map.get(Number(row.entryId))?.get(Number(row.headVersion));
                if (mapped != null) {
                    headVersion = mapped.newVersion;
                } else {
                    let repaired = 0;
                    for (const entry of revMap.map.get(Number(row.entryId))?.values() ?? []) {
                        if (entry.newVersion > repaired) {
                            repaired = entry.newVersion;
                        }
                    }
                    if (repaired > 0) {
                        headVersion = repaired;
                        stats.danglingHeadRepaired += 1;
                    } else {
                        stats.fileRowWithoutHistory += 1;
                    }
                }
            }
            insertRows.push([
                mappedPath,
                LegacyPathMapping.parent(mappedPath),
                String(row.entryKind),
                row.contentHash == null ? null : String(row.contentHash),
                headVersion,
                Number(row.mtimeMs),
            ]);
        }
        await tdbcTemplate.insertMultiValues(VfsUnifiedPathMigrationSql.insertLegacyEntryRows, insertRows);

        // 补种缺失目录行：根行 `/` + `/meta` `/workplace` `/projects` + `/meta/agents`
        //（步骤 8 的落盘目标；写链的 ensureParentDirs 幂等建同款行，这里预算进补种集
        // 让步骤 12 ①的目录对账口径完整）+ 每项目及其 meta|workplace|sessions、每会话根
        // 及其 meta|workplace（目录 id 从 chat_project / chat_session 取）+ 全部搬入目录的祖先链。
        const dirPaths = new Set<string>(["/", "/meta", "/meta/agents", "/workplace", "/projects"]);
        for (const path of movedDirPaths) {
            let cursor = LegacyPathMapping.parent(path);
            while (cursor !== "") {
                dirPaths.add(cursor);
                if (cursor === "/") {
                    break;
                }
                cursor = LegacyPathMapping.parent(cursor);
            }
        }
        for (const row of await tdbcTemplate.query<{ id: SqlValue }>(VfsUnifiedPathMigrationSql.listProjectIds, {})) {
            const pid = String(row.id);
            dirPaths.add(`/projects/${pid}`);
            dirPaths.add(`/projects/${pid}/meta`);
            dirPaths.add(`/projects/${pid}/workplace`);
            dirPaths.add(`/projects/${pid}/sessions`);
        }
        for (const [sid, pid] of await LegacyReader.sessionProjects(tx)) {
            const root = `/projects/${pid}/sessions/${sid}`;
            dirPaths.add(root);
            dirPaths.add(`${root}/meta`);
            dirPaths.add(`${root}/workplace`);
        }
        dirPaths.delete("");
        // 目录行精确对账（步骤 12 ①「目录行差额 = 补种行数，另账」）：终态 = 搬入目录 ∪ 补种集。
        for (const path of dirPaths) movedDirPaths.add(path);
        stats.expectedDirectoryRows = movedDirPaths.size;

        // 种子目录行与目录搬入行的 mtime 兜底（种子行无展示语义，列 NOT NULL 仅为满足 DDL）。
        const mtime = Date.now();
        const dirRows: Array<readonly unknown[]> = [...dirPaths].map((path) => [path, LegacyPathMapping.parent(path), mtime]);
        await tdbcTemplate.insertMultiValues(VfsUnifiedPathMigrationSql.insertDirectoryRows, dirRows);

        await tdbcTemplate.execute(DROP_OLD_ENTRY_TABLE_SQL, {});
        await tdbcTemplate.execute(RENAME_ENTRY_NEW_TABLE_SQL, {});
        await tdbcTemplate.execute(CREATE_ENTRY_PARENT_INDEX_SQL, {});
        await tdbcTemplate.execute(CREATE_ENTRY_CONTENT_HASH_INDEX_SQL, {});
        // 三个 blob 触发器按新表名重建（契约②：两表改名都完成之后、步骤 7/8 写入之前；
        // 语句与 canonical DDL 逐字同源——此节点上触发器必然不存在（随旧表消失），
        // IF NOT EXISTS 保留是与 canonical 同源可对照）。
        await tdbcTemplate.execute(CREATE_BLOB_INSERT_TRIGGER_SQL, {});
        await tdbcTemplate.execute(CREATE_BLOB_DELETE_TRIGGER_SQL, {});
        await tdbcTemplate.execute(CREATE_BLOB_UPDATE_TRIGGER_SQL, {});
    },

    /** 步骤 5：把检查点指针并入消息行（指针行聚合落 payload + 锚点哈希写 chat_message + 删旧表）。 */
    // nm-style: keep-public — spec §6.1 步骤 5 的独立 IO 管线阶段（锚点聚合 + payload 落库），index.ts 编排层单点调用是架构分层，不是可内联的薄包装。
    async rebuildCheckpoints(tx: TdbcConnection, revMap: RevisionMapResult, stats: MigrationStats): Promise<AnchorBuildStat[]> {
        const tdbcTemplate = new TdbcTemplate(tx);
        // 快照本体表已从 canonical DDL 退役，本步骤写 record 前按旧形态补建（幂等，老库已有则 no-op）。
        await tdbcTemplate.execute(CREATE_CHECKPOINT_RECORD_TABLE_SQL, {});
        const sessionProjects = await LegacyReader.sessionProjects(tx);
        // 逐锚点聚合指针行 → (相对路径, 新版本)。entry 在 → rev_map.path 去锚点会话
        // workplace 根前缀；entry 已删（孤儿保留版）→ 指针自身快照换算（去前导 /，
        // /tmp 已随统一映射成 workplace/tmp）。
        const pointers = await tdbcTemplate.query<{ sessionId: string; messageId: string; entryId: number; version: number; snapshot: string | null }>(VfsUnifiedPathMigrationSql.listLegacyPointers, {});
        stats.oldPointerRows = pointers.length;
        const byAnchor = new Map<string, { entries: CheckpointPayloadEntry[]; removed: number }>();
        for (const row of pointers) {
            const sessionId = String(row.sessionId);
            const anchorKey = `${sessionId}\u0000${String(row.messageId)}`;
            let bucket = byAnchor.get(anchorKey);
            if (bucket == null) {
                bucket = { entries: [], removed: 0 };
                byAnchor.set(anchorKey, bucket);
            }
            const entryId = Number(row.entryId);
            const oldVersion = Number(row.version);
            const key = `${entryId}:${oldVersion}`;
            const pid = sessionProjects.get(sessionId);
            if (!revMap.existingRevisions.has(key)) {
                stats.pointerDroppedDangling += 1;
                bucket.removed += 1;
                continue;
            }
            const mapped = revMap.map.get(entryId)?.get(oldVersion);
            if (mapped == null) {
                // 孤儿已被步骤 2 丢弃：会话行已删补不出 pid（S-10）或快照 NULL。
                if (pid == null) {
                    stats.pointerDroppedSessionGone += 1;
                } else {
                    stats.pointerDroppedOrphan += 1;
                }
                bucket.removed += 1;
                continue;
            }
            // entry 在（在册版本）：相对路径 = 绝对路径剥锚点会话 workplace 根；会话行已删时
            // 从路径自身的 /sessions/{sid}/workplace/ 段剥离，再兜底用指针快照，全无则剔除
            //（S-10 计数）。孤儿保留版（M3-18）不走 rev_map.path 单值——它只是定序第一条的
            // 快照换算，本锚点的条目按**指针自身快照**换算（含 /tmp → workplace/tmp 已随
            // 统一映射落在快照语义内）。
            let relPath: string | null = null;
            if (revMap.orphanKeys.has(key)) {
                if (row.snapshot != null) {
                    relPath = String(row.snapshot).replace(/^\//, "");
                }
            } else if (pid != null) {
                const root = LegacyPathMapping.map(`session:${pid}:${sessionId}`, "");
                if (mapped.path.startsWith(`${root}/`)) {
                    relPath = mapped.path.slice(root.length + 1);
                }
                if (relPath == null) {
                    const sessionSegment = `/sessions/${sessionId}/workplace/`;
                    const at = mapped.path.indexOf(sessionSegment);
                    if (at >= 0) {
                        relPath = mapped.path.slice(at + sessionSegment.length);
                    }
                }
                if (relPath == null && row.snapshot != null) {
                    relPath = String(row.snapshot).replace(/^\//, "");
                }
            }
            if (relPath == null) {
                stats.pointerDroppedSessionGone += 1;
                bucket.removed += 1;
                continue;
            }
            bucket.entries.push({ path: relPath, version: String(mapped.newVersion) });
        }

        // 新形态指针落在 chat_message.checkpoint_record_hash：老库 chat_message 尚未补列时
        // 先补列（列对齐跑在迁移之后）；checkpoint_record 已在本步骤开头按旧形态补建。
        const messageColumns = await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeTableColumns, { tableName: "chat_message" });
        if (!messageColumns.some((column) => column.name === "checkpoint_record_hash")) {
            await tdbcTemplate.execute(ADD_CHAT_MESSAGE_CHECKPOINT_RECORD_HASH_SQL, {});
        }
        const anchors = await tdbcTemplate.query<{ sessionId: string; messageId: string; createdAtMs: number }>(VfsUnifiedPathMigrationSql.listLegacyAnchors, {});
        stats.oldAnchorRows = anchors.length;
        const anchorStats: AnchorBuildStat[] = [];
        for (const anchor of anchors) {
            const sessionId = String(anchor.sessionId);
            const messageId = String(anchor.messageId);
            const bucket = byAnchor.get(`${sessionId}\u0000${messageId}`) ?? { entries: [], removed: 0 };
            const record = CheckpointPayload.encode(bucket.entries);
            // 同一棵树只存一份记录：payload 全同的锚点共享 record 行。
            await tdbcTemplate.execute(VfsUnifiedPathMigrationSql.insertCheckpointRecord, { recordHash: record.recordHash, payload: record.payload });
            const updated = await tdbcTemplate.execute(VfsUnifiedPathMigrationSql.updateChatMessageCheckpointHash, { sessionId, messageId, recordHash: record.recordHash });
            if (Number(updated.changes) > 0) {
                anchorStats.push({ sessionId, messageId, oldCount: bucket.entries.length + bucket.removed, removed: bucket.removed });
            }
        }
        await tdbcTemplate.execute(DROP_OLD_CHECKPOINT_TABLE_SQL, {});
        await tdbcTemplate.execute(DROP_POINTER_TABLE_SQL, {});
        return anchorStats;
    },

    /** 步骤 6：重建规则表（(scope_key, logical_path) → dir_path / path；join 不中丢弃计数）。 */
    // nm-style: keep-public — spec §6.1 步骤 6 的独立 IO 管线阶段（两规则表搬行 + 旧口径会话键补 pid），index.ts 编排层单点调用是架构分层，不是可内联的薄包装。
    async rebuildRules(tx: TdbcConnection, stats: MigrationStats): Promise<void> {
        const projectIds = new Set<string>();
        for (const row of await new TdbcTemplate(tx).query<{ id: SqlValue }>(VfsUnifiedPathMigrationSql.listProjectIds, {})) projectIds.add(String(row.id));
        const sessionProjects = await LegacyReader.sessionProjects(tx);

        // 规则行的 logical_path 与 VFS 域内树行同形态（global/project/session 域是域内
        // 相对路径如 /正文，两 meta 域自带 /meta 段）——映射与步骤 2 同口径。project-meta
        // 必须**前拼 /projects/{pid}**：按 /meta{logical} 拼会写出 /meta/meta/… 双前缀
        // 错位行，迁移后 meta 域规则全部失效且校验⑤的行数对账发现不了路径错位。
        // 规则表的会话键缺 pid（workplace-scope 旧口径 session:{sid}）：JOIN chat_session 补。
        const mapRulePath: RulePathMapper = (scopeKey: string, logicalPath: string) => {
            const suffix = logicalPath === "/" ? "" : logicalPath;
            if (scopeKey === "global") {
                return { path: `/workplace${suffix}`, droppedBy: null };
            }
            if (scopeKey === "global:meta") {
                return { path: logicalPath, droppedBy: null };
            }
            const projectMeta = scopeKey.match(/^project:([^:]+):meta$/);
            if (projectMeta) {
                if (!projectIds.has(projectMeta[1]!)) {
                    return { path: null, droppedBy: "project" };
                }
                return { path: `/projects/${projectMeta[1]!}${logicalPath}`, droppedBy: null };
            }
            const project = scopeKey.match(/^project:([^:]+)$/);
            if (project) {
                if (!projectIds.has(project[1]!)) {
                    return { path: null, droppedBy: "project" };
                }
                return { path: `/projects/${project[1]!}/workplace${suffix}`, droppedBy: null };
            }
            const session = scopeKey.match(/^session:([^:]+)$/);
            if (session) {
                const pid = sessionProjects.get(session[1]!);
                if (pid == null) {
                    return { path: null, droppedBy: "session" };
                }
                return { path: `/projects/${pid}/sessions/${session[1]!}/workplace${suffix}`, droppedBy: null };
            }
            const sessionPrefixed = scopeKey.match(/^session:([^:]+):([^:]+)$/);
            if (sessionPrefixed) {
                return { path: `/projects/${sessionPrefixed[1]!}/sessions/${sessionPrefixed[2]!}/workplace${suffix}`, droppedBy: null };
            }
            // nm-throw: keep — 迁移 fail-fast 契约：未知规则 scope_key 形态不可解释，抛错回滚停在旧状态（spec §6.1 步骤 6）。
            throw new Error(`[vfs-unified-path-v1] 不可识别的规则 scope_key: ${scopeKey}（path=${logicalPath}）`);
        };

        await LegacyTableRebuild.ruleTable({ tx,  stats, kind: "dir" }, mapRulePath);
        await LegacyTableRebuild.ruleTable({ tx,  stats, kind: "file" }, mapRulePath);
    },

    /** 单表搬行（dir / file 两组列集不同，语句与统计分开；流程同构）。 */
    async ruleTable({ tx,  stats, kind }: RuleTableParams, mapRulePath: RulePathMapper): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        const isDir = kind === "dir";
        if (isDir) {
            stats.oldDirRuleRows = await LegacyReader.countBy(tx,  VfsUnifiedPathMigrationSql.countDirRuleRows);
            await tdbcTemplate.execute(CREATE_DIR_RULE_NEW_TABLE_SQL, {});
        } else {
            stats.oldFileRuleRows = await LegacyReader.countBy(tx,  VfsUnifiedPathMigrationSql.countFileRuleRows);
            await tdbcTemplate.execute(CREATE_FILE_RULE_NEW_TABLE_SQL, {});
        }
        const insertRows: Array<readonly unknown[]> = [];
        if (isDir) {
            const rows = await tdbcTemplate.query<{ scopeKey: string; logicalPath: string; ruleEnabled: SqlValue; sortField: SqlValue; sortOrder: SqlValue; headCount: SqlValue; tailCount: SqlValue; fillPolicy: SqlValue }>(VfsUnifiedPathMigrationSql.listDirRuleRows, {});
            for (const row of rows) {
                const mapped = mapRulePath(String(row.scopeKey), String(row.logicalPath));
                if (mapped.path == null) {
                    LegacyTableRebuild.countDrop(stats, mapped.droppedBy);
                    continue;
                }
                insertRows.push([mapped.path, Number(row.ruleEnabled), String(row.sortField), String(row.sortOrder), Number(row.headCount), Number(row.tailCount), String(row.fillPolicy)]);
            }
        } else {
            const rows = await tdbcTemplate.query<{ scopeKey: string; logicalPath: string; inclusionMode: SqlValue }>(VfsUnifiedPathMigrationSql.listFileRuleRows, {});
            for (const row of rows) {
                const mapped = mapRulePath(String(row.scopeKey), String(row.logicalPath));
                if (mapped.path == null) {
                    LegacyTableRebuild.countDrop(stats, mapped.droppedBy);
                    continue;
                }
                insertRows.push([mapped.path, String(row.inclusionMode)]);
            }
        }
        await tdbcTemplate.insertMultiValues(isDir ? VfsUnifiedPathMigrationSql.insertDirRuleRows : VfsUnifiedPathMigrationSql.insertFileRuleRows, insertRows);
        await tdbcTemplate.execute(isDir ? DROP_OLD_DIR_RULE_TABLE_SQL : DROP_OLD_FILE_RULE_TABLE_SQL, {});
        await tdbcTemplate.execute(isDir ? RENAME_DIR_RULE_NEW_TABLE_SQL : RENAME_FILE_RULE_NEW_TABLE_SQL, {});
    },

    /** join 不中的规则行丢弃计数（project / session 两类，差额可解释）。 */
    countDrop(stats: MigrationStats, droppedBy: "project" | "session" | null): void {
        if (droppedBy === "project") {
            stats.ruleDroppedProjectGone += 1;
        } else {
            stats.ruleDroppedSessionGone += 1;
        }
    },
} as const;
