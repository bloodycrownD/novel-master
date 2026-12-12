/**
 * 消息 hide / show / tail 截断的统一副作用编排（§5.3：编排体自
 * message-transcript-effects.service 迁入，服务逐方法转调）。
 *
 * @module domain/manager/chat/message-transcript-effects
 */

import { Result } from "@/api/common/errors/either.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import { SessionApiPromptTokenEntry } from "@/internal/domain/repo/tokenizer/session-api-prompt-token-store.js";
import { Maintenance } from "@/internal/infra/task-scheduler/maintenance-registry.js";
import type { SetMessageFloorResult } from "@/internal/domain/manager/chat/message-floor-compensation.manager.js";
import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { SqliteSessionKkvRepository } from "@/internal/domain/repo/session-kkv/impl/sqlite-session-kkv.repository.js";

/** 消息 tail 截断 / 置位的统一副作用管理器。 */
export class MessageTranscriptEffectsManager {
    private get repos() { return CoreInternal.get("repos"); }

    private get sessionKkv() { return CoreInternal.get("sessionKkv"); }

    /** hide/show 补偿编排（内部行 messageFloorOps，无状态）。 */
    private get floorOps() { return CoreInternal.get("messageFloorOps"); }

    /** tail 截断：事务内 truncate + 清理安排 + prompt 占用双删失效。 */
    async truncateMessagesAfter(sessionId: string, afterSeq: number): Promise<void> {
        // 截断只删消息与检查点锚点，
        // 版本行回收交删锚点链提交后的清理安排（安排点②）。
        const out = await this.repos.execute(async (tx) => {
            await CoreInternal.get("truncateTail").truncate({ messageRepo: tx.get(SqliteMessageRepository), checkpointRepo: tx.get(SqliteMessageCheckpointRepository), sessionKkv: tx.get(SqliteSessionKkvRepository) }, { sessionId, afterSeq });
            return { kind: "completed", value: undefined };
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
