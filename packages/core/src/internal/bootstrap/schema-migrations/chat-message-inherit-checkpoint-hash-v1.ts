/**
 * `chat-message-inherit-checkpoint-hash-v1`：老消息没有快照指针的，补成同会话里
 * 序号在它之前最近一条带指针消息的指针。新消息在落库时就按这条规则继承，
 * 本迁移让存量消息也满足「每条消息都指向一份快照」，回滚只认锚点自己的指针。
 * 之前没有任何带指针消息的空位保持为空。
 *
 * @module bootstrap/schema-migrations/chat-message-inherit-checkpoint-hash-v1
 */

import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { BootstrapProbeSql } from "@/internal/generated/migration/bootstrap_probe.mapper.generated.js";
import { ChatMessageInheritCheckpointHashV1Sql } from "@/internal/generated/migration/chat_message_inherit_checkpoint_hash_v1.mapper.generated.js";
import type { SchemaMigration } from "./schema-migration.js";

export const ChatMessageInheritCheckpointHashV1: SchemaMigration = {
    id: "chat-message-inherit-checkpoint-hash-v1",
    async up(tx: TdbcConnection): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        const recordTables = await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeTable, { tableName: "checkpoint_record" });
        if (recordTables.length === 0) {
            return;
        }
        // 一条语句只补「之前已有带指针消息」的那一层空位，连续空位要一层一层往下补。
        for (let inherited = await tdbcTemplate.execute(ChatMessageInheritCheckpointHashV1Sql.inheritFromPrevious, {}); inherited.changes > 0; inherited = await tdbcTemplate.execute(ChatMessageInheritCheckpointHashV1Sql.inheritFromPrevious, {})) {
            // 补到没有行可补为止。
        }
    },
};
