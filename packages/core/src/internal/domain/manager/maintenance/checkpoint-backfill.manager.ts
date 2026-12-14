/**
 * checkpoint-backfill：给空窗消息补 baseline checkpoint 的启动任务（§3.5 任务清单）。
 *
 * 来源：`createBackfillBaselineOps(...).createOperation()`（现状生产未注册，本次新挂）。
 * per-session 操作形态保留——任务体内枚举 `chat_session` 全部在用会话（软删不入队：
 * 这些会话等手动清理真删，补点白做），逐个复用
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
import { BACKFILL_CURSOR_LAST_SCANNED_COUNT_KEY, SESSION_KKV_DOMAIN_BACKFILL_CURSOR } from "@/api/model/session-kkv/session-kkv-domains.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { MaintenanceRunContext, MaintenanceTask } from "../../../infra/task-scheduler/maintenance-registry.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";
import { Completed } from "@/api/common/errors/outcome.js";

/** checkpoint-backfill 任务（原对象字面量补成类，对象装配「对象字面量补成类」口径，VersionCleanupTask 同款；由 bootstrap 装配点现造登记）。 */
export class CheckpointBackfillTask implements MaintenanceTask {
    readonly id = "checkpoint-backfill" as const;

    /** 事务入口（红线「管理器不碰连接」）：取仓储与开事务经内部行 repos。 */
    private get repos() { return CoreContainer.get("repos"); }

    async run({ batchBudget }: MaintenanceRunContext): Promise<{ done: boolean }> {
        const aliveSessions = (await this.repos.get(SqliteSessionRepository).listAlive()).slice(0, batchBudget);
        const entryRepo = this.repos.get(SqliteVfsEntryRepository);
        const checkpointRepo = this.repos.get(SqliteMessageCheckpointRepository);
        const messageRepo = this.repos.get(SqliteMessageRepository);
        const sessionKkv = this.repos.get(SqliteSessionKkvRepository);
        for (const session of aliveSessions) {
            // 与 backfillMissingBaselines 同款三段：段 0 短路判定 → 段 1 只读扫描 →
            // 段 2 短事务补写；确认无空窗才写游标，无 live 文件不算确认。
            // 回填族 ops 取内部行 backfillBaselineOps（构造参数整改：构造函数清空，通道与
            // 会话定位改由调用方逐方法上传同一份 deps——四个 conn repo 保持外提、各段复用）。
            const ops = CoreContainer.get("backfillBaselineOps");
            const opsDeps = { entryRepo, checkpointRepo, messageRepo, sessionKkv, projectId: session.projectId, sessionId: session.id };
            const decision = await ops.decideShortCircuit(opsDeps);
            if (decision.kind === "short-circuit") {
                if (decision.newCursor !== decision.previousCursor) {
                    await sessionKkv.set(session.id, SESSION_KKV_DOMAIN_BACKFILL_CURSOR, BACKFILL_CURSOR_LAST_SCANNED_COUNT_KEY, String(decision.newCursor));
                }
                continue;
            }
            const scan = await ops.scanGap(opsDeps);
            if (scan.gapMessageIds.length === 0 && !scan.confirmedNoGap) {
                continue;
            }
            const out = await Transactional.execute(async (tx) => {
                const result = await ops.writeGap(tx, { sessionId: session.id, scan });
                if (result.confirmedNoGap) {
                    await tx.get(SqliteSessionKkvRepository).set(session.id, SESSION_KKV_DOMAIN_BACKFILL_CURSOR, BACKFILL_CURSOR_LAST_SCANNED_COUNT_KEY, String(decision.count));
                }
                return new Completed(undefined);
            });
            // nm-throw: keep — 本任务契约走异常通道（schedule / runAllAtStartup 的吞错通道兜住，原 DB 失败冒泡同款）：failed 在事务 Outcome 边界原样转回异常，错误码不变。
            if (out.kind === "failed") throw out.error;
        }
        return { done: aliveSessions.length < batchBudget };
    }
}
