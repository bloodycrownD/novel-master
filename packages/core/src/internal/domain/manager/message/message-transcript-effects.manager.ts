/**
 * 消息 hide / show / tail 截断的统一副作用编排。
 *
 * @module domain/manager/message/message-transcript-effects
 */

import { Result } from "@/api/common/errors/result.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { SetMessageFloorResult } from "@/internal/domain/manager/message/message-floor-compensation.manager.js";

/** 消息 tail 截断 / 置位的统一副作用管理器。 */
export class MessageTranscriptEffectsManager extends BaseManager {
    protected readonly row = "messageTranscriptEffectsManager";

    private get truncateTailManager() { return this.container.get("truncateTailManager"); }
    private get messageFloorOps() { return this.container.get("messageFloorOps"); }

    /** tail 截断：事务内 truncate。 */
    // nm-style: keep-public — MessageTranscriptEffectsService 端口方法，服务逐方法转调；事务边界无法内联进服务层。
    async truncateMessagesAfter(sessionId: string, afterSeq: number): Promise<void> {
        // 截断只删消息（检查点指针随消息行删除），版本行与孤儿记录留待手动「数据清理」回收。
        const out = await this.transactional((self) => self.truncateTailManager.truncate({ sessionId, afterSeq }));
        if (!out.ok) {
            // nm-throw: keep — 方法签名承诺 void（服务逐方法转调），失败沿 rejection 冒泡给调用链端点；错误码不变。
            throw out.error;
        }
    }

    /** hide 前缀 + show 后缀；不 truncate；不 capture worktree 块。 */
    async setMessageFloorAtMessage(_projectId: string, sessionId: string, messageId: string): Promise<Result<SetMessageFloorResult, AppError>> {
        return this.messageFloorOps.apply({ sessionId, messageId });
    }
}
