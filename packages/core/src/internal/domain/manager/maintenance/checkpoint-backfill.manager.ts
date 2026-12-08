/**
 * checkpoint-backfill：给空窗消息补 baseline checkpoint 的启动任务（§3.5 任务清单）。
 *
 * 来源：`BackfillBaselineCheckpoints.createOperation`（现状生产未注册，本次新挂）。
 * per-session 操作形态保留——任务体内枚举 `chat_session` 全部在用会话（软删不入队：
 * purge 队列成员不补点，否则启动期先补点、purge-deleted 又清掉），逐个复用
 * decideShortCircuit / scanGap / writeGap（游标仍在 session KKV），batchBudget
 * 控制单次处理的会话数。每轮发送前补点（run-agent-turn）与导入链补点保持不变。
 *
 * @module domain/manager/maintenance/checkpoint-backfill
 */

import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import { SqliteSessionKkvRepository } from "@/internal/domain/repo/session-kkv/impl/sqlite-session-kkv.repository.js";
import { SqliteSessionRepository } from "@/internal/domain/repo/chat/impl/sqlite-session.repository.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { BackfillBaselineCheckpoints } from "@/internal/domain/manager/message-checkpoint/backfill-baseline-checkpoints.manager.js";
import { BACKFILL_CURSOR_LAST_SCANNED_COUNT_KEY, SESSION_KKV_DOMAIN_BACKFILL_CURSOR } from "@/api/model/session-kkv/session-kkv-domains.js";
import type { MaintenanceTask } from "../../../infra/task-scheduler/maintenance-registry.js";

export const CheckpointBackfillTask: MaintenanceTask = {
    id: "checkpoint-backfill",
    async run({ conn, batchBudget }) {
        const aliveSessions = (await new SqliteSessionRepository(conn).listAlive()).slice(0, batchBudget);
        const entryRepo = new SqliteVfsEntryRepository(conn);
        const checkpointRepo = new SqliteMessageCheckpointRepository(conn);
        const messageRepo = new SqliteMessageRepository(conn);
        const sessionKkv = new SqliteSessionKkvRepository(conn);
        for (const session of aliveSessions) {
            // 与 backfillMissingBaselines 同款三段：段 0 短路判定 → 段 1 只读扫描 →
            // 段 2 短事务补写；确认无空窗才写游标，无 live 文件不算确认。
            const decision = await BackfillBaselineCheckpoints.decideShortCircuit({ sessionKkv, messageRepo, checkpointRepo, sessionId: session.id });
            if (decision.kind === "short-circuit") {
                if (decision.newCursor !== decision.previousCursor) {
                    await sessionKkv.set(session.id, SESSION_KKV_DOMAIN_BACKFILL_CURSOR, BACKFILL_CURSOR_LAST_SCANNED_COUNT_KEY, String(decision.newCursor));
                }
                continue;
            }
            const scan = await BackfillBaselineCheckpoints.scanGap({ entryRepo, messageRepo, checkpointRepo, projectId: session.projectId, sessionId: session.id });
            if (scan.gapMessageIds.length === 0 && !scan.confirmedNoGap) {
                continue;
            }
            await conn.transaction(async (tx) => {
                const result = await BackfillBaselineCheckpoints.writeGap({ checkpointRepo: new SqliteMessageCheckpointRepository(tx), sessionId: session.id, scan });
                if (result.confirmedNoGap) {
                    await new SqliteSessionKkvRepository(tx).set(session.id, SESSION_KKV_DOMAIN_BACKFILL_CURSOR, BACKFILL_CURSOR_LAST_SCANNED_COUNT_KEY, String(decision.count));
                }
            });
        }
        return { done: aliveSessions.length < batchBudget };
    },
} as const;
