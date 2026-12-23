/**
 * 消息 hide / show / tail 截断的统一副作用编排（§5.3：编排体自
 * message-transcript-effects.service 迁入，服务逐方法转调）。
 *
 * @module domain/manager/message/message-transcript-effects
 */

import { Result } from "@/api/common/errors/result.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { SessionApiPromptTokenEntry } from "@/internal/domain/repository/tokenizer/impl/session-api-prompt-token-store.repository.js";
import type { SetMessageFloorResult } from "@/internal/domain/manager/message/message-floor-compensation.manager.js";

/** 消息 tail 截断 / 置位的统一副作用管理器。 */
export class MessageTranscriptEffectsManager extends BaseManager {
    protected readonly row = "messageTranscriptEffectsManager";

    /** tail 截断：事务内 truncate + prompt 占用双删失效。 */
    // nm-style: keep-public — MessageTranscriptEffectsService 端口方法，服务逐方法转调；事务边界无法内联进服务层。
    async truncateMessagesAfter(sessionId: string, afterSeq: number): Promise<void> {
        // 截断只删消息与检查点锚点，版本行与孤儿记录留待手动「数据清理」回收。
        const out = await this.transactional(async (self) => {
            const truncation = await self.container.get("truncateTailManager").truncate({ sessionId, afterSeq });
            if (!truncation.ok) {
                return Result.err(truncation.error);
            }
            return Result.ok(undefined);
        });
        if (!out.ok) {
            // nm-throw: keep — 方法签名承诺 void（服务逐方法转调），事务失败沿 rejection 冒泡给调用链端点（原 DB 失败冒泡同款）：failed 在事务 Outcome 边界原样转回异常，错误码不变。
            throw out.error;
        }
        // 与 MessageManager.truncateAfter 同口径：tail 删除后可见 prompt 变了，API 占用
        // 双删（进程内热层 + session KKV 行），否则陈旧占用会继续参与阈值判定。
        await SessionApiPromptTokenEntry.invalidate(this.container.get("sessionKkv"), sessionId);
    }

    /** hide 前缀 + show 后缀；不 truncate；不 capture worktree 块。 */
    async setMessageFloorAtMessage(_projectId: string, sessionId: string, messageId: string): Promise<Result<SetMessageFloorResult, AppError>> {
        return this.container.get("messageFloorOps").apply({ sessionId, messageId });
    }
}
