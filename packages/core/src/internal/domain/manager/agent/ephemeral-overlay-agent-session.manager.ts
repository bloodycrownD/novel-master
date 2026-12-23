/**
 * In-memory overlay on a chat session: reads base visible history, appends only to RAM.
 *
 * Used by {@link runRunAgentAction} so event-triggered agents do not persist turns.
 *
 * @module domain/manager/agent/ephemeral-overlay-agent-session
 */

import type { AgentSession } from "./chat-agent-session.manager.js";
import { AgentSessionMessageBuilder } from "@/internal/domain/component/agent/agent-session-message.builder.js";
import type { ChatMessageData, MessageContent } from "@/api/model/message/message.js";
import type { MessageUsage } from "@/internal/domain/model/message/message-usage.js";
import type { MessageAttachment } from "@/api/model/message/message-attachment.schema.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";

/** {@link EphemeralOverlayAgentSession.append} 的消息选项（overlay 不落库，但保留附件透传）。 */
interface EphemeralAppendOptions {
    provider?: string | null;
    modelName?: string | null;
    providerId?: string | null;
    raw?: Record<string, unknown> | null;
    usage?: MessageUsage;
    /**
   * 结构化附件：overlay 虽然不落 SQLite，但附件必须带上——
   * event 触发的 agent run 若挂附件，静默丢弃会让提示词链路少掉整份
   * 文件正文（hydrate 读的就是 message.attachments）。
   */
    attachments?: readonly MessageAttachment[];
}

interface EphemeralCompleteChanges {
    content?: MessageContent;
    usage?: MessageUsage;
    raw?: Record<string, unknown> | null;
    provider?: string | null;
    providerId?: string | null;
    modelName?: string | null;
}

/**
 * {@link AgentSession} that lists base + overlay messages; {@link append} never hits SQLite.
 */
export class EphemeralOverlayAgentSession {
    private readonly overlay: ChatMessageData[] = [];
    private nextSeq = 1_000_000_000;

    /** 工作区 / KKV 归属透传 base——overlay 不改变归属，构造期绑定（base 的归属 id 是构造固定的 readonly 字段，值恒等）。 */
    readonly workplaceScopeSessionId: string;
    readonly kkvScopeSessionId: string;

    constructor(private readonly base: AgentSession, readonly sessionId: string) {
        this.workplaceScopeSessionId = base.workplaceScopeSessionId;
        this.kkvScopeSessionId = base.kkvScopeSessionId;
    }

    async list(): Promise<readonly ChatMessageData[]> {
        const base = await this.base.list();
        return [...base, ...this.overlay];
    }

    async append(role: string, content: MessageContent, options?: EphemeralAppendOptions): Promise<Result<ChatMessageData, AppError>> {
        const seq = this.nextSeq++;
        const message = AgentSessionMessageBuilder.build({ sessionId: this.sessionId, id: `ephemeral-${seq}`, seq, role, content, options });
        this.overlay.push(message);
        return Result.ok(message);
    }

    async begin(role: string, content: MessageContent, options?: EphemeralAppendOptions): Promise<Result<ChatMessageData, AppError>> {
        const seq = this.nextSeq++;
        const message = AgentSessionMessageBuilder.build({ sessionId: this.sessionId, id: `ephemeral-${seq}`, seq, role, content, options });
        this.overlay.push(message);
        return Result.ok(message);
    }

    async complete(messageId: string, changes: EphemeralCompleteChanges): Promise<Result<boolean, AppError>> {
        const idx = this.overlay.findIndex((m) => m.id === messageId);
        if (idx >= 0) {
            const existing = this.overlay[idx]!;
            this.overlay[idx] = {
                ...existing,
                ...(changes.content !== undefined ? { content: changes.content } : {}),
                ...(changes.raw !== undefined ? { raw: changes.raw } : {}),
                ...(changes.provider !== undefined ? { provider: changes.provider } : {}),
                ...(changes.providerId !== undefined ? { providerId: changes.providerId } : {}),
                ...(changes.modelName !== undefined ? { modelName: changes.modelName } : {}),
                ...(changes.usage !== undefined ? { usage: changes.usage } : {}),
            };
            return Result.ok(true);
        }
        return Result.ok(false);
    }

    async updateByParams(messageId: string, changes: EphemeralCompleteChanges): Promise<Result<boolean, AppError>> {
        const idx = this.overlay.findIndex((m) => m.id === messageId);
        if (idx >= 0) {
            const existing = this.overlay[idx]!;
            this.overlay[idx] = {
                ...existing,
                ...(changes.content !== undefined ? { content: changes.content } : {}),
                ...(changes.raw !== undefined ? { raw: changes.raw } : {}),
                ...(changes.provider !== undefined ? { provider: changes.provider } : {}),
                ...(changes.providerId !== undefined ? { providerId: changes.providerId } : {}),
                ...(changes.modelName !== undefined ? { modelName: changes.modelName } : {}),
                ...(changes.usage !== undefined ? { usage: changes.usage } : {}),
            };
            return Result.ok(true);
        }
        return Result.ok(false);
    }

    hideRange(fromSeq: number, toSeq: number): Promise<Result<number, AppError>> {
        return this.base.hideRange(fromSeq, toSeq);
    }

    /** nm-style: keep-public — 检查器跨类同名误判：AgentSession 端口契约方法，三个实现共享此名。 */
    async truncateAfterMessage(afterMessageId: string | null): Promise<Result<void, AppError>> {
        // EphemeralOverlayAgentSession 只在 RAM overlay 里追加消息；
        // base 列表是只读历史，不在本职责范围内截断。
        if (afterMessageId == null) {
            this.overlay.length = 0;
            return Result.ok(undefined);
        }
        const idx = this.overlay.findIndex((m) => m.id === afterMessageId);
        if (idx >= 0) {
            // anchor 命中 overlay：只截 overlay
            this.overlay.splice(idx + 1);
            return Result.ok(undefined);
        }
        // anchor 命中 base（turn 起点在历史里）：overlay 整段都是本 turn 写的，全清
        this.overlay.length = 0;
        return Result.ok(undefined);
    }
}
