/**
 * 共享 tail 截断事务逻辑（批量删与回滚共用）。
 *
 * 截断只删消息与检查点锚点：版本行的回收由删锚点链的 service 层调用点在提交后安排
 * 清理任务（version-cleanup）。
 *
 * @module domain/manager/message-checkpoint/truncate-tail
 */

import { SESSION_KKV_COMPOSER_STATUS_DOMAINS } from "@/api/model/session-kkv/session-kkv-domains.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SqliteMessageRepository } from "@/internal/domain/repository/chat/impl/sqlite-message.repository.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repository/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { SqliteSessionKkvRepository } from "@/internal/domain/repository/session-kkv/impl/sqlite-session-kkv.repository.js";
import { AbortError } from "@/internal/infra/abort/create-abort-error.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/** tail 截断事务参数。 */
export type TruncateTailParams = {
    readonly sessionId: string;
    readonly afterSeq: number;
};

/** 共享 tail 截断事务体（登记内部行 truncateTail）。 */
export class TruncateTail extends BaseManager {
    protected readonly row = "truncateTail";

    /**
     * 在已有事务内截断 tail 消息并清理 checkpoint。
     *
     * 调用方必须已在事务内，经事务范围容器取本管理器实例：已知失败与中断都靠抛错触发
     * 整体回滚，事务外调用没有回滚面。
     *
     * 1. 子查询列出 seq > afterSeq 的 tail → deleteCheckpointsForMessages（只删锚点行）
     * 2. messages.deleteAfterSeq(sessionId, afterSeq)
     * 3. 若 tail 非空 → 清空 Composer 无叉 chip 对应 kkv 域
     */
    async truncate(params: TruncateTailParams): Promise<Result<void, AppError>> {
        const { sessionId, afterSeq } = params;
        const repositories = this.container.get("repositoryManager");
        const messageRepository = repositories.get(SqliteMessageRepository);
        const checkpointRepository = repositories.get(SqliteMessageCheckpointRepository);
        const sessionKkvRepository = repositories.get(SqliteSessionKkvRepository);

        // 拉 tail（seq > afterSeq ⟺ seq >= afterSeq + 1）：id 列表删除链素材。
        // 本函数在事务内执行：已知失败与中断都必须抛错才能触发整体回滚。
        const tailRead = await messageRepository.listBySessionFromSeq(sessionId, afterSeq + 1);
        if (tailRead.kind === "failed") {
            return Result.err(tailRead.error);
        }
        if (tailRead.kind !== "completed") {
            // nm-throw: keep — 取消哨兵：hooks 未注入时中断分支不可达，命中即调用链被改动，按事务边界语义转抛。
            throw AbortError.create();
        }
        const tailIds = tailRead.value.map((m) => m.id);

        if (tailIds.length > 0) {
            const checkpointsDeleted = await checkpointRepository.deleteCheckpointsForMessages(sessionId, tailIds);
            if (!checkpointsDeleted.ok) {
                return Result.err(checkpointsDeleted.error);
            }
        }
        const messagesDeleted = await messageRepository.deleteAfterSeq(sessionId, afterSeq);
        if (!messagesDeleted.ok) {
            return Result.err(messagesDeleted.error);
        }

        if (tailIds.length > 0) {
            for (const domain of SESSION_KKV_COMPOSER_STATUS_DOMAINS) {
                const cleared = await sessionKkvRepository.clearDomain(sessionId, domain);
                if (!cleared.ok) {
                    return Result.err(cleared.error);
                }
            }
        }
        return Result.ok(undefined);
    }
}
