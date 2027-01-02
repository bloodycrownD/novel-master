/**
 * `session-final-rate-fold-v1`：末速快照从 session kkv（`stream_metrics` 域
 * `finalRate` 键）折进会话行 `run_state.finalRate` 后删旧 KKV 行。
 *
 * 会话行已有合法 `run_state` 时只补 `finalRate` 字段，其余字段原样保留；`run_state`
 * 为空（从未跑过或被清空）或 JSON 损坏时构造一份 `settled` 状态承载末速，时间戳取
 * 快照采样时刻（缺失时取迁移时刻）保证 elapsed 为 0，计数与 token 源按快照/缺省兜底。
 * 旧 KKV 值原样作为 `finalRate` 字符串保存；迁完删除 `stream_metrics` 域全部行（含孤儿）。
 * 可重复执行：第二次没有待迁行，删除为空操作。
 *
 * @module bootstrap/schema-migrations/session-final-rate-fold-v1
 */

import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { BootstrapProbeSql } from "@/internal/generated/migration/bootstrap_probe.mapper.generated.js";
import { SessionRunStateLegacySql } from "@/internal/generated/migration/session_run_state_legacy.mapper.generated.js";
import { SessionFinalRateFoldV1Sql, SessionFinalRateFoldV1SqlParams } from "@/internal/generated/migration/session_final_rate_fold_v1.mapper.generated.js";
import type { SchemaMigration } from "./schema-migration.js";

const log = LogFactory.create("bootstrap.migrations.session-final-rate-fold-v1");

/** DDL 通道豁免 mapper 的先例（migration-ddl.ts）：ALTER 语句不进 mapper xml。 */
const ADD_CHAT_SESSION_RUN_STATE_COLUMN_SQL = "ALTER TABLE chat_session ADD COLUMN run_state TEXT NULL";

const RUN_STATUSES: ReadonlySet<string> = new Set(["starting", "running", "settled"]);


type FinalRateRow = {
    readonly session_id: string;
    readonly value: string;
    readonly run_state: string | null;
};

export const SessionFinalRateFoldV1: SchemaMigration = {
    id: "session-final-rate-fold-v1",
    async up(tx: TdbcConnection): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        const sessionColumns = new Set((await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeChatSessionColumns, {})).map((column) => String(column.name)));
        if (!sessionColumns.has("run_state")) {
            await tdbcTemplate.execute(ADD_CHAT_SESSION_RUN_STATE_COLUMN_SQL, {});
        }
        // 两条语句当前均无占位参数；按生成 mapper 的参数清单构造参数对象，避免清单与调用处脱节。
        const listParams = Object.fromEntries(SessionFinalRateFoldV1SqlParams.listFinalRateRows.map((name) => [name, undefined]));
        const deleteParams = Object.fromEntries(SessionFinalRateFoldV1SqlParams.deleteFinalRateRows.map((name) => [name, undefined]));
        const rows = await tdbcTemplate.query<FinalRateRow>(SessionFinalRateFoldV1Sql.listFinalRateRows, listParams);
        for (const row of rows) {
            let existing: Record<string, unknown> | null = null;
            if (row.run_state != null && row.run_state !== "") {
                try {
                    const parsed: unknown = JSON.parse(row.run_state);
                    if (parsed != null && typeof parsed === "object" && !Array.isArray(parsed)) {
                        const record = parsed as Record<string, unknown>;
                        if (RUN_STATUSES.has(String(record.status))) {
                            existing = record;
                        }
                    }
                } catch {
                    existing = null;
                }
            }
            let next: Record<string, unknown>;
            if (existing != null) {
                next = { ...existing, finalRate: row.value };
            } else {
                // 旧末速快照最小解析（原 StreamFinalRate 已随运行状态持久化退役）。
                let snapshot: { readonly tokens: number; readonly atMs: number; readonly runId?: string } | null = null;
                try {
                    const parsed: unknown = JSON.parse(row.value);
                    if (parsed != null && typeof parsed === "object") {
                        const { rate, tokens, atMs, runId } = parsed as Record<string, unknown>;
                        if (typeof rate === "number" && Number.isFinite(rate) && rate >= 0) {
                            snapshot = {
                                tokens: typeof tokens === "number" && Number.isFinite(tokens) ? tokens : 0,
                                atMs: typeof atMs === "number" && Number.isFinite(atMs) ? atMs : 0,
                                ...(typeof runId === "string" && runId.length > 0 ? { runId } : {}),
                            };
                        }
                    }
                } catch {
                    snapshot = null;
                }
                const atMs = snapshot != null && snapshot.atMs > 0 ? snapshot.atMs : Date.now();
                next = {
                    status: "settled",
                    runId: snapshot?.runId ?? "",
                    startedAtMs: atMs,
                    textChars: 0,
                    thinkingChars: 0,
                    completionTokens: snapshot?.tokens ?? 0,
                    tokenSource: "heuristic",
                    updatedAtMs: atMs,
                    finalRate: row.value,
                };
            }
            await tdbcTemplate.execute(SessionRunStateLegacySql.updateSessionRunStateById, {
                sessionId: String(row.session_id),
                runState: JSON.stringify(next),
            });
        }
        await tdbcTemplate.execute(SessionFinalRateFoldV1Sql.deleteFinalRateRows, deleteParams);
        log.warn(`session-final-rate-fold-v1：${rows.length} 行末速折进 chat_session.run_state.finalRate，旧 session_kkv 行已删除`);
    },
};
