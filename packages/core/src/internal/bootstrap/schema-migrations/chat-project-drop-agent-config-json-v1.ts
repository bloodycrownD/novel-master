/**
 * `chat-project-drop-agent-config-json-v1`：删掉 chat_project 的 agent_config_json 列。
 *
 * 项目级智能体配置已下线，列里只是已下线功能的残留数据，不需要保留。
 *
 * @module bootstrap/schema-migrations/chat-project-drop-agent-config-json-v1
 */

import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { BootstrapProbeSql } from "@/internal/generated/migration/bootstrap_probe.mapper.generated.js";
import type { SchemaMigration } from "./schema-migration.js";

/** DDL 通道豁免 mapper 的先例（migration-ddl.ts）：ALTER 语句不进 mapper xml。 */
const DROP_AGENT_CONFIG_COLUMN_SQL = "ALTER TABLE chat_project DROP COLUMN agent_config_json";

export const ChatProjectDropAgentConfigJsonV1: SchemaMigration = {
    id: "chat-project-drop-agent-config-json-v1",
    async up(tx: TdbcConnection): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        const columns = new Set((await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeChatProjectColumns, {})).map((column) => column.name));
        if (!columns.has("agent_config_json")) {
            return;
        }
        await tdbcTemplate.execute(DROP_AGENT_CONFIG_COLUMN_SQL, {});
    },
};
