/**
 * `chat-message-attachments-prune-v1`：把存量 `chat_message.attachments_json` 里不合规的附件一次性丢掉。
 *
 * 写侧一直在追加时校验，不合规的只可能是早期版本写入的行；读侧改成只做 JSON 解析后，
 * 存量清理挪到这里做一次，不再每次读取都重跑校验。
 * 一条不合规不牵连其余；整段不是合法 JSON 数组、或丢完全部为空时写回 NULL。改写前后相同就不写库（幂等）。
 *
 * @module bootstrap/schema-migrations/chat-message-attachments-prune-v1
 */

import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { messageAttachmentSchema } from "@/api/model/message/message-attachment.schema.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { ChatMessageSql } from "@/internal/generated/sql/message/chat_message.mapper.generated.js";
import { BootstrapProbeSql } from "@/internal/generated/migration/bootstrap_probe.mapper.generated.js";
import type { SchemaMigration } from "./schema-migration.js";

const log = LogFactory.create("bootstrap.migration.chat-message-attachments-prune-v1");

type AttachmentRow = { id: string; attachments_json: string | null };

export const ChatMessageAttachmentsPruneV1: SchemaMigration = {
    id: "chat-message-attachments-prune-v1",
    async up(tx: TdbcConnection): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        // attachments_json 列由列对齐补出，而对齐跑在迁移之后：还没这一列的旧库尚未进入
        // 附件时代，没有附件可剪。不探测就查会拿裸 no-such-column 炸掉整个启动事务。
        const columns = await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeTableColumns, { tableName: "chat_message" });
        if (columns.some((column) => column.name === "attachments_json")) {
            const rows: AttachmentRow[] = await tdbcTemplate.query<AttachmentRow>(ChatMessageSql.listAttachmentRows, {});
            let rewrittenRows = 0;
            for (const row of rows) {
                let items: unknown;
                try {
                    items = JSON.parse(String(row.attachments_json));
                } catch {
                    items = null;
                }
                const kept = Array.isArray(items) ? items.filter((item) => messageAttachmentSchema.safeParse(item).success) : [];
                if (Array.isArray(items) && kept.length === items.length) {
                    continue;
                }
                await tdbcTemplate.execute(ChatMessageSql.updateByParams, { id: row.id, attachmentsJson: kept.length === 0 ? null : JSON.stringify(kept) });
                rewrittenRows += 1;
            }
            log.info(`migration pruned attachments on ${rewrittenRows} chat_message row(s)`);
        }
    },
};
