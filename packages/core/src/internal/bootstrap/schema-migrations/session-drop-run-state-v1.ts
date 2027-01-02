/**
 * `session-drop-run-state-v1`：运行状态不再持久化，删除 `chat_session.run_state` 列。
 *
 * 会话是否在运行只由回合管理器内存登记表回答；重启后一律视为停止态，半截正文
 * 与思考已在消息表的流式 assistant 行里，末速也不再保存。幂等：列不存在时 no-op。
 *
 * @module bootstrap/schema-migrations/session-drop-run-state-v1
 */

import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { BootstrapProbeSql } from "@/internal/generated/migration/bootstrap_probe.mapper.generated.js";
import type { SchemaMigration } from "./schema-migration.js";

const log = LogFactory.create("bootstrap.migrations.session-drop-run-state-v1");

/** DDL 通道豁免 mapper 的先例（migration-ddl.ts）：ALTER 语句不进 mapper xml。 */
const DROP_CHAT_SESSION_RUN_STATE_COLUMN_SQL = "ALTER TABLE chat_session DROP COLUMN run_state";

export const SessionDropRunStateV1: SchemaMigration = {
    id: "session-drop-run-state-v1",
    async up(tx: TdbcConnection): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        const tables = await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeTable, { tableName: "chat_session" });
        if (tables.length === 0) {
            return;
        }
        const columns = new Set((await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeChatSessionColumns, {})).map((column) => String(column.name)));
        if (!columns.has("run_state")) {
            return;
        }
        await tdbcTemplate.execute(DROP_CHAT_SESSION_RUN_STATE_COLUMN_SQL, {});
        log.warn("session-drop-run-state-v1：chat_session.run_state 列已删除，运行状态只保留在内存登记表");
    },
};
