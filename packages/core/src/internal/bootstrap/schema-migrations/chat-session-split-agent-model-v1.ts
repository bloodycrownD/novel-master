/**
 * `chat-session-split-agent-model-v1`：把 chat_session.agent_config_json 里的 agentId / modelId
 * 搬到独立的 agent_id / model_id 两列，再删掉旧 JSON 列。
 *
 * 旧 JSON 缺少 agentId（或解析失败 / 非对象）的行两列都落 NULL。迁移先于列对齐执行，
 * 所以新列在这里按需补出；旧列已不存在（新库或已迁移）时整条跳过。
 *
 * @module bootstrap/schema-migrations/chat-session-split-agent-model-v1
 */

import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { ChatSessionSql } from "@/internal/generated/sql/chat/chat_session.mapper.generated.js";
import { BootstrapProbeSql } from "@/internal/generated/migration/bootstrap_probe.mapper.generated.js";
import type { SchemaMigration } from "./schema-migration.js";

const log = LogFactory.create("bootstrap.migration.chat-session-split-agent-model-v1");

/** DDL 通道豁免 mapper 的先例（migration-ddl.ts）：ALTER 语句不进 mapper xml。 */
const ADD_COLUMN_SQL = {
    agent_id: "ALTER TABLE chat_session ADD COLUMN agent_id TEXT NULL",
    model_id: "ALTER TABLE chat_session ADD COLUMN model_id TEXT NULL",
} as const;

type AgentConfigRow = { readonly id: string; readonly agent_config_json: string | null };

export const ChatSessionSplitAgentModelV1: SchemaMigration = {
    id: "chat-session-split-agent-model-v1",
    async up(tx: TdbcConnection): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        const columns = new Set((await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeChatSessionColumns, {})).map((column) => column.name));
        if (!columns.has("agent_config_json")) {
            return;
        }
        for (const [column, sql] of Object.entries(ADD_COLUMN_SQL)) {
            if (!columns.has(column)) {
                await tdbcTemplate.execute(sql, {});
            }
        }
        const rows = await tdbcTemplate.query<AgentConfigRow>(ChatSessionSql.listAgentConfigRows, {});
        for (const row of rows) {
            let agentId: string | null = null;
            let modelId: string | null = null;
            try {
                const parsed: unknown = JSON.parse(String(row.agent_config_json));
                if (parsed != null && typeof parsed === "object" && !Array.isArray(parsed)) {
                    const record = parsed as Record<string, unknown>;
                    if (typeof record.agentId === "string" && record.agentId !== "") {
                        agentId = record.agentId;
                        if (typeof record.modelId === "string" && record.modelId !== "") {
                            modelId = record.modelId;
                        }
                    }
                }
            } catch {
                // 坏 JSON 按没有 agentId 处理：两列落 NULL。
            }
            await tdbcTemplate.execute(ChatSessionSql.updateById, { id: row.id, agentId, modelId });
        }
        await tdbcTemplate.execute("ALTER TABLE chat_session DROP COLUMN agent_config_json", {});
        log.info(`migration split agent/model columns for ${rows.length} chat_session row(s)`);
    },
};
