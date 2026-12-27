/**
 * `chat-message-checkpoint-record-hash-v1`：把独立指针表 `message_checkpoint` 的
 * record_hash 搬到对应 `chat_message.checkpoint_record_hash`，再删掉指针表。
 *
 * 先补列（老库的 schema-column-align 在本迁移之后才执行）→ 回填消息行指针 → DROP 旧表。
 * 旧表不存在（新库 / 已迁移 / vfs-unified-path-v1 已把指针落到消息行）时只补列后跳过。
 *
 * @module bootstrap/schema-migrations/chat-message-checkpoint-record-hash-v1
 */

import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { BootstrapProbeSql } from "@/internal/generated/migration/bootstrap_probe.mapper.generated.js";
import { ChatMessageSql } from "@/internal/generated/sql/message/chat_message.mapper.generated.js";
import type { SchemaMigration } from "./schema-migration.js";

/** DDL 通道豁免 mapper 的先例（migration-ddl.ts）：ALTER/DROP 语句不进 mapper xml。 */
const ADD_COLUMN_SQL = "ALTER TABLE chat_message ADD COLUMN checkpoint_record_hash TEXT NULL";
const DROP_LEGACY_ANCHOR_TABLE_SQL = "DROP TABLE message_checkpoint";

export const ChatMessageCheckpointRecordHashV1: SchemaMigration = {
    id: "chat-message-checkpoint-record-hash-v1",
    async up(tx: TdbcConnection): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        const columns = await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeTableColumns, { tableName: "chat_message" });
        if (!columns.some((column) => column.name === "checkpoint_record_hash")) {
            await tdbcTemplate.execute(ADD_COLUMN_SQL, {});
        }
        const legacyTables = await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeTable, { tableName: "message_checkpoint" });
        if (legacyTables.length === 0) {
            return;
        }
        await tdbcTemplate.execute(ChatMessageSql.copyCheckpointRecordHashesFromLegacyAnchor, {});
        await tdbcTemplate.execute(DROP_LEGACY_ANCHOR_TABLE_SQL, {});
    },
};
