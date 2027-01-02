/**
 * `session-run-state-fold-v1`：运行状态从独立 `session_run_state` 表折进
 * `chat_session.run_state` 列后删表。
 *
 * 历史行只搬生命周期与指标（status/runId/startedAtMs/textChars/thinkingChars/
 * completionTokens/tokenSource/updatedAtMs），半截正文/思考/待回流子链接随契约
 * 退役不再搬——中断现场的半截正文改从消息表最后一条 assistant 行读。旧库若
 * 还停在 token 两列未补的形态，按 0 / 'heuristic' 兜底。完成后幂等删旧表。
 *
 * @module bootstrap/schema-migrations/session-run-state-fold-v1
 */

import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import type { SessionRunState, SessionRunStatus } from "@/api/model/session-run-state/session-run-state.js";
import { BootstrapProbeSql } from "@/internal/generated/migration/bootstrap_probe.mapper.generated.js";
import { ChatSessionSql } from "@/internal/generated/sql/chat/chat_session.mapper.generated.js";
import type { SchemaMigration } from "./schema-migration.js";

const log = LogFactory.create("bootstrap.migrations.session-run-state-fold-v1");

/** DDL 通道豁免 mapper 的先例（migration-ddl.ts）：ALTER/DROP 语句不进 mapper xml。 */
const ADD_CHAT_SESSION_RUN_STATE_COLUMN_SQL = "ALTER TABLE chat_session ADD COLUMN run_state TEXT NULL";
const DROP_SESSION_RUN_STATE_TABLE_SQL = "DROP TABLE IF EXISTS session_run_state";

type LegacyRunStateRow = {
    readonly session_id: string;
    readonly run_id: string | null;
    readonly status: string;
    readonly started_at_ms: number | null;
    readonly text_chars: number | null;
    readonly thinking_chars: number | null;
    readonly completion_tokens?: number | null;
    readonly token_source?: string | null;
    readonly updated_at_ms: number | null;
};

const RUN_STATUSES: ReadonlySet<string> = new Set<SessionRunStatus>(["starting", "running", "settled"]);

function numberOrZero(value: number | null | undefined): number {
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export const SessionRunStateFoldV1: SchemaMigration = {
    id: "session-run-state-fold-v1",
    async up(tx: TdbcConnection): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        const legacyTables = await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeTable, { tableName: "session_run_state" });
        if (legacyTables.length === 0) {
            return;
        }
        const sessionColumns = new Set((await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeChatSessionColumns, {})).map((column) => String(column.name)));
        if (!sessionColumns.has("run_state")) {
            await tdbcTemplate.execute(ADD_CHAT_SESSION_RUN_STATE_COLUMN_SQL, {});
        }
        const legacyColumns = new Set((await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeTableColumns, { tableName: "session_run_state" })).map((column) => String(column.name)));
        const hasTokens = legacyColumns.has("completion_tokens") && legacyColumns.has("token_source");
        const rows = await tdbcTemplate.query<LegacyRunStateRow>(hasTokens ? ChatSessionSql.listSessionRunStateRowsWithTokens : ChatSessionSql.listSessionRunStateRowsWithoutTokens, {});
        let copied = 0;
        for (const row of rows) {
            if (!RUN_STATUSES.has(row.status)) {
                continue;
            }
            const state: SessionRunState = {
                status: row.status as SessionRunStatus,
                runId: row.run_id ?? "",
                startedAtMs: numberOrZero(row.started_at_ms),
                textChars: numberOrZero(row.text_chars),
                thinkingChars: numberOrZero(row.thinking_chars),
                completionTokens: numberOrZero(row.completion_tokens),
                tokenSource: row.token_source === "usage" ? "usage" : "heuristic",
                updatedAtMs: numberOrZero(row.updated_at_ms),
            };
            await tdbcTemplate.execute(ChatSessionSql.updateSessionRunStateById, {
                sessionId: String(row.session_id),
                runState: JSON.stringify(state),
            });
            copied += 1;
        }
        await tdbcTemplate.execute(DROP_SESSION_RUN_STATE_TABLE_SQL, {});
        log.warn(`session-run-state-fold-v1：${copied}/${rows.length} 行运行状态折进 chat_session.run_state，旧表已删除`);
    },
};
