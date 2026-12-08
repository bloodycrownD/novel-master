/**
 * {@link MessageTranscriptEffectsService} 默认实现。
 *
 * @module service/chat/impl/message-transcript-effects.service
 */

import { Result } from "@/api/common/errors/either.js";
import { AppError } from "@/api/common/errors/app-error.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SessionApiPromptTokenEntry } from "@/internal/domain/repo/tokenizer/session-api-prompt-token-store.js";
import { TruncateTail } from "@/internal/domain/manager/message-checkpoint/truncate-tail-in-transaction.manager.js";
import { createTruncateTailDeps } from "@/internal/domain/manager/message-checkpoint/checkpoint-repo-deps.manager.js";
import { Maintenance } from "@/internal/infra/task-scheduler/maintenance-registry.js";
import { MessageFloorCompensation, type SetMessageFloorResult } from "@/internal/domain/manager/chat/message-floor-compensation.manager.js";
import type { SessionKkvService } from "@/internal/domain/repo/session-kkv/port/session-kkv.port.js";
import type { DefaultMessageManager } from "@/internal/domain/manager/chat/message.manager.js";
import type { MessageTranscriptEffectsService } from "../port/message-transcript-effects.port.js";

/** {@link DefaultMessageTranscriptEffectsService} 依赖。 */
interface MessageTranscriptEffectsServiceDeps {
    readonly conn: TdbcConnection;
    readonly messages: Pick<DefaultMessageManager, "get" | "hideRange" | "showRange" | "listBySessionTail">;
    readonly sessionKkv: SessionKkvService;
}

/**
 * 消息 hide / show / tail 截断的统一副作用实现。
 */
export class DefaultMessageTranscriptEffectsService implements MessageTranscriptEffectsService {
    constructor(private readonly deps: MessageTranscriptEffectsServiceDeps) {}

    /** nm-style: keep-public — MessageTranscriptEffectsService 端口方法，desktop IPC handler 经 runtime 调用；内联会拆掉端口契约。 */
    async truncateMessagesAfter(sessionId: string, afterSeq: number): Promise<void> {
        // 变更点 24：sweepRevisions 缺口随参数退役消除——截断只删消息与检查点锚点，
        // 版本行回收交删锚点链提交后的清理安排（安排点②）。
        await this.deps.conn.transaction(async (tx) => {
            await TruncateTail.truncate(createTruncateTailDeps(tx), { sessionId, afterSeq });
        });
        Maintenance.schedule(this.deps.conn, "version-cleanup", "checkpoint-record-gc");
        // 与 MessageService.truncateAfter 同口径：tail 删除后可见 prompt 变了，API 占用
        // 双删（进程内热层 + session KKV 行），否则陈旧占用会继续参与阈值判定。
        await SessionApiPromptTokenEntry.invalidate(this.deps.sessionKkv, sessionId);
    }

    /** nm-style: keep-public — MessageTranscriptEffectsService 端口方法；hide/show 补偿编排权威在 MessageFloorCompensation。 */
    async setMessageFloorAtMessage(_projectId: string, sessionId: string, messageId: string): Promise<Result<SetMessageFloorResult, AppError>> {
        return MessageFloorCompensation.apply({ messages: this.deps.messages, sessionKkv: this.deps.sessionKkv }, { sessionId, messageId });
    }
}
