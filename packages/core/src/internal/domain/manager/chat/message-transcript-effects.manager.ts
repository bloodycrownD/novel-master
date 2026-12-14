/**
 * 消息 hide / show / tail 截断的统一副作用编排（§5.3：编排体自
 * message-transcript-effects.service 迁入，服务逐方法转调）。
 *
 * @module domain/manager/chat/message-transcript-effects
 */

import { Result } from "@/api/common/errors/either.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { SessionApiPromptTokenEntry } from "@/internal/domain/repo/tokenizer/impl/session-api-prompt-token-store.repository.js";
import { Maintenance } from "@/internal/infra/task-scheduler/maintenance-registry.js";
import type { SetMessageFloorResult } from "@/internal/domain/manager/chat/message-floor-compensation.manager.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";
import { Completed } from "@/api/common/errors/outcome.js";

/** 消息 tail 截断 / 置位的统一副作用管理器。 */
export class MessageTranscriptEffectsManager {

    private get sessionKkv() { return CoreContainer.get("sessionKkv"); }

    /** hide/show 补偿编排（内部行 messageFloorOps，无状态）。 */
    private get floorOps() { return CoreContainer.get("messageFloorOps"); }

    /** tail 截断：事务内 truncate + 清理安排 + prompt 占用双删失效。 */
    async truncateMessagesAfter(sessionId: string, afterSeq: number): Promise<void> {
        // 截断只删消息与检查点锚点，
        // 版本行回收交删锚点链提交后的清理安排（安排点②）。
        const out = await Transactional.execute(async (tx) => {
            await CoreContainer.get("truncateTail").truncate(tx, { sessionId, afterSeq });
            return new Completed(undefined);
        });
        // nm-throw: keep — 方法签名承诺 void（服务逐方法转调），事务失败沿 rejection 冒泡给调用链端点（原 DB 失败冒泡同款）：failed 在事务 Outcome 边界原样转回异常，错误码不变。
        if (out.kind === "failed") throw out.error;
        Maintenance.schedule("version-cleanup", "checkpoint-record-gc");
        // 与 MessageService.truncateAfter 同口径：tail 删除后可见 prompt 变了，API 占用
        // 双删（进程内热层 + session KKV 行），否则陈旧占用会继续参与阈值判定。
        await SessionApiPromptTokenEntry.invalidate(this.sessionKkv, sessionId);
    }

    /** hide 前缀 + show 后缀；不 truncate；不 capture worktree 块。 */
    async setMessageFloorAtMessage(_projectId: string, sessionId: string, messageId: string): Promise<Result<SetMessageFloorResult, AppError>> {
        return this.floorOps.apply({ sessionId, messageId });
    }
}
