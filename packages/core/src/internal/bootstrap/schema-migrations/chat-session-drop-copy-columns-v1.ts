/**
 * `chat-session-drop-copy-columns-v1`：清理旧异步复制的 copying 占位，并删掉
 * chat_session 的 copy_status / copy_source_session_id / copy_source_seq 三列。
 *
 * 会话复制已改为同步单事务：copying 占位是永远到不了终点的半成品，先按会话清理
 * 消息（检查点指针随消息行删除）、KKV、文件缓存引用、运行状态、VFS 条目与版本记录，再删会话行。
 * failed 行保留为普通会话（可能有部分内容，由用户决定去留）。最后删三列，并
 * 回收本次清理后无引用的 checkpoint_record / file_cache / vfs blob。
 *
 * @module bootstrap/schema-migrations/chat-session-drop-copy-columns-v1
 */

import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { Path } from "@/api/common/util/path.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { ChatSessionSql } from "@/internal/generated/sql/chat/chat_session.mapper.generated.js";
import { ChatMessageSql } from "@/internal/generated/sql/message/chat_message.mapper.generated.js";
import { SessionKkvSql } from "@/internal/generated/sql/session-kkv/session_kkv.mapper.generated.js";
import { FileCacheSql } from "@/internal/generated/sql/session-kkv/file_cache.mapper.generated.js";
import { SessionRunStateSql } from "@/internal/generated/sql/session-run-state/session_run_state.mapper.generated.js";
import { VfsEntrySql } from "@/internal/generated/sql/vfs/vfs_entry.mapper.generated.js";
import { VfsRevisionSql } from "@/internal/generated/sql/vfs/vfs_revision.mapper.generated.js";
import { VfsContentStoreSql } from "@/internal/generated/sql/vfs/vfs_content_store.mapper.generated.js";
import { BootstrapProbeSql } from "@/internal/generated/migration/bootstrap_probe.mapper.generated.js";
import type { SchemaMigration } from "./schema-migration.js";

/** DDL 通道豁免 mapper 的先例（migration-ddl.ts）：CREATE/DROP/ALTER 语句不进 mapper xml。 */
const DROP_COPY_COLUMN_SQL = {
    copy_status: "ALTER TABLE chat_session DROP COLUMN copy_status",
    copy_source_session_id: "ALTER TABLE chat_session DROP COLUMN copy_source_session_id",
    copy_source_seq: "ALTER TABLE chat_session DROP COLUMN copy_source_seq",
} as const;
const DELETE_CHECKPOINT_RECORDS_NOT_REFERENCED_SQL = "DELETE FROM checkpoint_record WHERE record_hash NOT IN (SELECT DISTINCT checkpoint_record_hash FROM chat_message WHERE checkpoint_record_hash IS NOT NULL)";

type CopyColumn = keyof typeof DROP_COPY_COLUMN_SQL;

/** 旧异步复制留下的占位清理 + 三列退役（幂等：列已不存在时整条跳过）。 */
export const ChatSessionDropCopyColumnsV1: SchemaMigration = {
    id: "chat-session-drop-copy-columns-v1",
    async up(tx: TdbcConnection): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        const columns = new Set((await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeChatSessionColumns, {})).map((column) => column.name));
        const present = (Object.keys(DROP_COPY_COLUMN_SQL) as CopyColumn[]).filter((column) => columns.has(column));
        if (present.length === 0) {
            return;
        }
        if (columns.has("copy_status")) {
            const copying = await tdbcTemplate.query<{ id: string; projectId: string }>(ChatSessionSql.listCopyingSessions, {});
            for (const session of copying) {
                const root = VfsRoots.sessionRoot(session.projectId, session.id);
                const rangeEnd = Path.subtreeRangeEnd(root);
                // 检查点指针随 chat_message 行一起删除（指针列已并入消息行）。
                await tdbcTemplate.execute(ChatMessageSql.deleteByParams, { sessionId: session.id });
                await tdbcTemplate.execute(SessionKkvSql.deleteBySession, { sessionId: session.id });
                await tdbcTemplate.execute(FileCacheSql.deleteEntriesBySession, { sessionId: session.id });
                await tdbcTemplate.execute(SessionRunStateSql.deleteBySession, { sessionId: session.id });
                // 先删条目再删版本：版本删除触发器据此把无 entry 引用且 ref_count 归零的 blob 一并回收。
                await tdbcTemplate.execute(VfsEntrySql.deleteByParams, { rootPath: root, rangeEnd });
                await tdbcTemplate.execute(VfsRevisionSql.deleteByParams, { rootPath: root, rangeEnd });
                await tdbcTemplate.execute(ChatSessionSql.deleteById, { id: session.id });
            }
            if (copying.length > 0) {
                const recordTables = await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeTable, { tableName: "checkpoint_record" });
                if (recordTables.length > 0) {
                    await tdbcTemplate.execute(DELETE_CHECKPOINT_RECORDS_NOT_REFERENCED_SQL, {});
                }
                await tdbcTemplate.execute(FileCacheSql.deleteOrphanBlobs, {});
                await tdbcTemplate.execute(VfsContentStoreSql.deleteUnreferenced, {});
            }
        }
        for (const column of present) {
            await tdbcTemplate.execute(DROP_COPY_COLUMN_SQL[column], {});
        }
    },
};
