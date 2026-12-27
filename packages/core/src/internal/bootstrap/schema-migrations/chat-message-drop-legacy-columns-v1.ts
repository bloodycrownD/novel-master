import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { ChatMessageSql } from "@/internal/generated/sql/message/chat_message.mapper.generated.js";
import type { SchemaMigration } from "./schema-migration.js";

/** DDL 通道豁免 mapper 的先例（migration-ddl.ts）：CREATE/DROP/ALTER 语句不进 mapper xml。 */
const DROP_COLUMN_SQL = {
    content_encoding: "ALTER TABLE chat_message DROP COLUMN content_encoding",
    content_blob: "ALTER TABLE chat_message DROP COLUMN content_blob",
    raw_json: "ALTER TABLE chat_message DROP COLUMN raw_json",
    provider_id: "ALTER TABLE chat_message DROP COLUMN provider_id",
    provider: "ALTER TABLE chat_message DROP COLUMN provider",
} as const;

/**
 * 删掉 chat_message 的五个历史列：
 * - content_encoding / content_blob：正文早已只写明文（content_json），两列不再读写。
 *   压缩列还有非空行的老库不删这两列——读路径已经只认 content_json，这里只是不悄悄丢掉旧数据的最后一份。
 * - raw_json：已没有任何写入方。
 * - provider_id：账本行改由调用方直接给服务商配置 id，消息上不再存。
 * - provider：协议快照已并入账本行（usage_record.provider），消息上不再存；本迁移必须排在
 *   chat-message-content-blocks-v2 之后，那一步读这列给存量块补 protocol。
 */
export const ChatMessageDropLegacyColumnsV1: SchemaMigration = {
    id: "chat-message-drop-legacy-columns-v1",
    async up(tx: TdbcConnection): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        const present = new Set((await tdbcTemplate.query<{ name: string }>(ChatMessageSql.listLegacyColumns, {})).map((column) => column.name));
        if (present.size === 0) {
            return;
        }
        // 数压缩行的语句用到 content_blob，列在才数。
        const legacy = present.has("content_blob");
        const rows = legacy ? await tdbcTemplate.query<{ n: number }>(ChatMessageSql.countLegacyContentBlobRows, {}) : [{ n: 0 }];
        if (Number(rows[0]?.n ?? 0) > 0) {
            present.delete("content_encoding");
            present.delete("content_blob");
        }
        for (const [column, sql] of Object.entries(DROP_COLUMN_SQL)) {
            if (present.has(column)) {
                await tdbcTemplate.execute(sql, {});
            }
        }
    },
};
