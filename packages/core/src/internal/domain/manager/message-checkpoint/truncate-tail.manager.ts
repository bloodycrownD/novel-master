/**
 * 共享 tail 截断事务逻辑（批量删与回滚共用）。
 *
 * 截断只删消息与检查点锚点；版本行与孤儿记录由调用方在提交后安排回收。
 *
 * @module domain/manager/message-checkpoint/truncate-tail.manager
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SESSION_KKV_COMPOSER_STATUS_DOMAINS } from "@/api/model/session-kkv/session-kkv-domains.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { AbortError } from "@/internal/infra/abort/create-abort-error.js";

/** tail 截断事务参数。 */
export type TruncateTailParams = {
    readonly sessionId: string;
    readonly afterSeq: number;
};

/** 共享 tail 截断事务体。 */
export class TruncateTailManager extends BaseManager {
    protected readonly row = "truncateTailManager";

    private get messageRepository() { return this.container.get("messageRepository"); }
    // nm-style: keep-public — 依赖取值属性按 nm-tmp-rule 3.11 统一写法，单点使用也照写。
    private get messageCheckpointRepository() { return this.container.get("messageCheckpointRepository"); }
    // nm-style: keep-public — 依赖取值属性按 nm-tmp-rule 3.11 统一写法，单点使用也照写。
    private get sessionKkvRepository() { return this.container.get("sessionKkvRepository"); }

    /**
     * 在已有事务内截断 tail 消息并清理 checkpoint。
     *
     * 调用方必须已在事务内，经事务范围容器取本管理器实例：已知失败与中断都靠抛错触发
     * 整体回滚，事务外调用没有回滚面。
     */
    async truncate(params: TruncateTailParams): Promise<Result<void, AppError>> {
        const { sessionId, afterSeq } = params;
        const tailRead = await this.messageRepository.listBySessionFromSeq(sessionId, afterSeq + 1);
        if (tailRead.kind !== "completed") {
            if (tailRead.kind === "failed") {
                return Result.err(tailRead.error);
            }
            // nm-throw: keep — 取消哨兵：本方法只经 Result 通道返回，事务回调无法承载 Outcome 中断分支；hooks 未注入时此分支不可达，命中即调用链被改动，按事务边界语义转抛。
            throw AbortError.create();
        }
        const tailIds = tailRead.value.map((message) => message.id);

        if (tailIds.length > 0) {
            const checkpointsDeleted = await this.messageCheckpointRepository.deleteByParams({ sessionId, messageIds: tailIds });
            if (!checkpointsDeleted.ok) {
                return Result.err(checkpointsDeleted.error);
            }
        }
        const messagesDeleted = await this.messageRepository.deleteAfterSeq(sessionId, afterSeq);
        if (!messagesDeleted.ok) {
            return Result.err(messagesDeleted.error);
        }
        if (tailIds.length > 0) {
            for (const domain of SESSION_KKV_COMPOSER_STATUS_DOMAINS) {
                const cleared = await this.sessionKkvRepository.clearDomain(sessionId, domain);
                if (!cleared.ok) {
                    return Result.err(cleared.error);
                }
            }
        }
        return Result.ok(undefined);
    }
}
