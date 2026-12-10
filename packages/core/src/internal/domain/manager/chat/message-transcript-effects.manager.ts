/**
 * 消息 hide / show / tail 截断的统一副作用编排（§5.3：编排体自
 * message-transcript-effects.service 迁入，服务逐方法转调）。
 *
 * @module domain/manager/chat/message-transcript-effects
 */

import { Result } from "@/api/common/errors/either.js";
import { AppError } from "@/api/common/errors/app-error.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { LongTaskHooks } from "@/api/model/abort/abort-scope.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import { SessionApiPromptTokenEntry } from "@/internal/domain/repo/tokenizer/session-api-prompt-token-store.js";
import { TruncateTail } from "@/internal/domain/manager/message-checkpoint/truncate-tail-in-transaction.manager.js";
import { createTruncateTailDeps } from "@/internal/domain/manager/message-checkpoint/checkpoint-repo-deps.manager.js";
import { Maintenance } from "@/internal/infra/task-scheduler/maintenance-registry.js";
import { createMessageFloorOps, type MessageFloorOps, type SetMessageFloorResult } from "@/internal/domain/manager/chat/message-floor-compensation.manager.js";
import type { SessionKkvService } from "@/internal/domain/repo/session-kkv/port/session-kkv.port.js";

/** 消息读口窄切片（get/hideRange/showRange/listBySessionTail，与 FloorCompensationMessagesSlice 同形）。 */
export interface TranscriptEffectsMessagesSlice {
    get(id: string): Promise<Result<ChatMessageData, AppError>>;
    hideRange(sessionId: string, fromSeq: number, toSeq: number): Promise<Result<number, AppError>>;
    showRange(sessionId: string, fromSeq: number, toSeq: number): Promise<Result<number, AppError>>;
    listBySessionTail(sessionId: string, options: { limit: number }, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>>;
}

/** {@link MessageTranscriptEffectsManager} 依赖。 */
export interface MessageTranscriptEffectsManagerDeps {
    readonly conn: TdbcConnection;
    /** run 时段消息读口（get/hideRange/showRange/listBySessionTail 承自 MessageService 端口面）。 */
    readonly messages: TranscriptEffectsMessagesSlice;
    readonly sessionKkv: SessionKkvService;
}

/** 消息 tail 截断 / 置位的统一副作用管理器。 */
export class MessageTranscriptEffectsManager {
    private readonly floorOps: MessageFloorOps;

    constructor(private readonly deps: MessageTranscriptEffectsManagerDeps) {
        this.floorOps = createMessageFloorOps(deps);
    }

    /** tail 截断：事务内 truncate + 清理安排 + prompt 占用双删失效。 */
    async truncateMessagesAfter(sessionId: string, afterSeq: number): Promise<void> {
        // 截断只删消息与检查点锚点，
        // 版本行回收交删锚点链提交后的清理安排（安排点②）。
        await this.deps.conn.transaction(async (tx) => {
            await TruncateTail.truncate(createTruncateTailDeps(tx), { sessionId, afterSeq });
        });
        Maintenance.schedule(this.deps.conn, "version-cleanup", "checkpoint-record-gc");
        // 与 MessageService.truncateAfter 同口径：tail 删除后可见 prompt 变了，API 占用
        // 双删（进程内热层 + session KKV 行），否则陈旧占用会继续参与阈值判定。
        await SessionApiPromptTokenEntry.invalidate(this.deps.sessionKkv, sessionId);
    }

    /** hide 前缀 + show 后缀；不 truncate；不 capture worktree 块。 */
    async setMessageFloorAtMessage(_projectId: string, sessionId: string, messageId: string): Promise<Result<SetMessageFloorResult, AppError>> {
        return this.floorOps.apply({ sessionId, messageId });
    }
}
