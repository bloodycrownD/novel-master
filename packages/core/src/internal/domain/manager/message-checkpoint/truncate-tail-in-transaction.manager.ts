/**
 * 共享 tail 截断事务逻辑（批量删与回滚共用）。
 *
 * 变更点 24：截断只删消息与检查点锚点——`sweepRevisions` / `deferGlobalOrphanGc`
 * 参数随统一路径重做退役，版本行的回收由删锚点链的 service 层调用点在提交后安排
 * 清理任务（回滚链过渡期挂 DeferredRevisionOrphanGc.schedule，Step 7 统一切换
 * version-cleanup）。
 *
 * @module domain/manager/message-checkpoint/truncate-tail-in-transaction
 */

import type { MessageRepository } from "@/internal/domain/repo/chat/port/message.port.js";
import type { CheckpointRepoDeps } from "./checkpoint-repo-deps.manager.js";
import { SESSION_KKV_COMPOSER_STATUS_DOMAINS, SESSION_KKV_DOMAIN_BACKFILL_CURSOR } from "@/api/model/session-kkv/session-kkv-domains.js";
import type { SessionKkvRepository } from "@/internal/domain/repo/session-kkv/port/session-kkv.port.js";
import { AbortError } from "@/internal/infra/abort/create-abort-error.js";

/** tail 截断事务参数。 */
export type TruncateTailParams = {
    readonly sessionId: string;
    readonly afterSeq: number;
};

/** `TruncateTail.truncate` 依赖（共享底座里只取 checkpoint 一项）。 */
export type TruncateTailDeps = Pick<CheckpointRepoDeps, "checkpointRepo"> & {
    readonly messageRepo: MessageRepository;
    /** Composer 状态条真源：session kkv（tail 非空时按域清空）。 */
    readonly sessionKkv: SessionKkvRepository;
};

export const TruncateTail = {
    /**
   * 在已有事务内截断 tail 消息并清理 checkpoint。
   *
   * **前置条件：调用方必须已在事务内**（原 `truncateTailInTransaction` 的
   * InTransaction 语义随成员名收缩移到这里）：已知失败与中断都靠抛错触发
   * 整体回滚，事务外调用没有回滚面。
   *
   * 1. 子查询列出 seq > afterSeq 的 tail → deleteCheckpointsForMessages（只删锚点行）
   * 2. messages.deleteAfterSeq(sessionId, afterSeq)
   * 3. 若 tail 非空 → 清 backfill 游标（seq 复用防线）+ 清空 Composer 无叉 chip 对应 kkv 域
   */
    async truncate(deps: TruncateTailDeps, params: TruncateTailParams): Promise<void> {
        const { sessionId, afterSeq } = params;

        // 拉 tail（seq > afterSeq ⟺ seq >= afterSeq + 1）：id 列表删除链素材。
        // read 引用 −1（尾截断的消息不再持有 revision）已随 E1 清理版退役。
        // 本函数在事务内执行：已知失败与中断都必须抛错才能触发整体回滚。
        const tailRead = await deps.messageRepo.listBySessionFromSeq(sessionId, afterSeq + 1);
        // nm-throw: keep — 事务回滚边界：已知失败抛错触发整体回滚，事务外调用没有回滚面。
        if (tailRead.kind === "failed") throw tailRead.error;
        // nm-throw: keep — 取消哨兵：hooks 未注入时中断分支不可达，命中即调用链被改动，按事务边界语义转抛。
        if (tailRead.kind !== "completed") throw AbortError.create();
        const tailIds = tailRead.value.map((m) => m.id);

        if (tailIds.length > 0) {
            await deps.checkpointRepo.deleteCheckpointsForMessages(sessionId, tailIds);
        }
        await deps.messageRepo.deleteAfterSeq(sessionId, afterSeq);

        if (tailIds.length > 0) {
            // 发生删除即清 backfill 游标（seq 复用防线）：tail 删除后新消息会复用被删
            // 的 seq，残留游标按行数圈段会错位——清掉让下次判定回退全量自愈。
            await deps.sessionKkv.clearDomain(sessionId, SESSION_KKV_DOMAIN_BACKFILL_CURSOR);
            for (const domain of SESSION_KKV_COMPOSER_STATUS_DOMAINS) {
                await deps.sessionKkv.clearDomain(sessionId, domain);
            }
        }
    },
} as const;
