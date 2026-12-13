/**
 * 共享 tail 截断事务逻辑（批量删与回滚共用）。
 *
 * 截断只删消息与检查点锚点：版本行的回收由删锚点链的 service 层调用点在提交后安排
 * 清理任务（version-cleanup）。
 *
 * @module domain/manager/message-checkpoint/truncate-tail-in-transaction
 */

import { SESSION_KKV_COMPOSER_STATUS_DOMAINS, SESSION_KKV_DOMAIN_BACKFILL_CURSOR } from "@/api/model/session-kkv/session-kkv-domains.js";
import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { SqliteSessionKkvRepository } from "@/internal/domain/repo/session-kkv/impl/sqlite-session-kkv.repository.js";
import { AbortError } from "@/internal/infra/abort/create-abort-error.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";

/** tail 截断事务参数。 */
export type TruncateTailParams = {
    readonly sessionId: string;
    readonly afterSeq: number;
};

/** 共享 tail 截断事务体（原 TruncateTail 对象字面量补成类，登记内部行 truncateTail——对象装配拍板②）。 */
export class TruncateTail {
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
   *
   * 事务写法定稿：`tx: TxRepositories` 由方法直收（标注与事务取件口参数成对），
   * 三个仓储在方法体里经取件口按类取——调用方用事务回调给的 tx 现造传入的旧形态
   * 退役（外层根连接在事务持锁期间不可用，那是死锁不是报错）。
   */
    @Transactional
    async truncate(tx: TxRepositories, params: TruncateTailParams): Promise<void> {
        const { sessionId, afterSeq } = params;
        const messageRepo = tx.get(SqliteMessageRepository);
        const checkpointRepo = tx.get(SqliteMessageCheckpointRepository);
        const sessionKkv = tx.get(SqliteSessionKkvRepository);

        // 拉 tail（seq > afterSeq ⟺ seq >= afterSeq + 1）：id 列表删除链素材。
        // 本函数在事务内执行：已知失败与中断都必须抛错才能触发整体回滚。
        const tailRead = await messageRepo.listBySessionFromSeq(sessionId, afterSeq + 1);
        // nm-throw: keep — 事务回滚边界：已知失败抛错触发整体回滚，事务外调用没有回滚面。
        if (tailRead.kind === "failed") throw tailRead.error;
        // nm-throw: keep — 取消哨兵：hooks 未注入时中断分支不可达，命中即调用链被改动，按事务边界语义转抛。
        if (tailRead.kind !== "completed") throw AbortError.create();
        const tailIds = tailRead.value.map((m) => m.id);

        if (tailIds.length > 0) {
            await checkpointRepo.deleteCheckpointsForMessages(sessionId, tailIds);
        }
        await messageRepo.deleteAfterSeq(sessionId, afterSeq);

        if (tailIds.length > 0) {
            // 发生删除即清 backfill 游标（seq 复用防线）：tail 删除后新消息会复用被删
            // 的 seq，残留游标按行数圈段会错位——清掉让下次判定回退全量自愈。
            await sessionKkv.clearDomain(sessionId, SESSION_KKV_DOMAIN_BACKFILL_CURSOR);
            for (const domain of SESSION_KKV_COMPOSER_STATUS_DOMAINS) {
                await sessionKkv.clearDomain(sessionId, domain);
            }
        }
    }
}
