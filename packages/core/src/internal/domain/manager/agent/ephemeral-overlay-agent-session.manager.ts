/**
 * In-memory overlay on a chat session: reads base visible history, appends only to RAM.
 *
 * Used by {@link runRunAgentAction} so event-triggered agents do not persist turns.
 *
 * @module domain/manager/agent/ephemeral-overlay-agent-session
 */

import type { AgentSession } from "./chat-agent-session.manager.js";
import { AgentSessionMessageBuilder } from "@/internal/domain/component/agent/agent-session-message.builder.js";
import type { NovelMasterChatMessage } from "@/api/model/message/message.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { MessageStreamChanges } from "@/api/model/message/message-changes.js";

/**
 * {@link AgentSession} that lists base + overlay messages; {@link append} never hits SQLite.
 */
export class EphemeralOverlayAgentSession {
    private readonly overlay: NovelMasterChatMessage[] = [];
    private nextSeq = 1_000_000_000;

    /** 工作区 / KKV 归属透传 base——overlay 不改变归属，构造期绑定（base 的归属 id 是构造固定的 readonly 字段，值恒等）。 */
    readonly workplaceScopeSessionId: string;
    readonly kkvScopeSessionId: string;

    constructor(private readonly base: AgentSession, readonly sessionId: string) {
        this.workplaceScopeSessionId = base.workplaceScopeSessionId;
        this.kkvScopeSessionId = base.kkvScopeSessionId;
    }

    async list(): Promise<readonly NovelMasterChatMessage[]> {
        const base = await this.base.list();
        return [...base, ...this.overlay];
    }

    async append(message: NovelMasterChatMessage): Promise<Result<NovelMasterChatMessage, AppError>> {
        const seq = this.nextSeq++;
        const stored = AgentSessionMessageBuilder.build({ sessionId: this.sessionId, id: `ephemeral-${seq}`, seq, message });
        this.overlay.push(stored);
        return Result.ok(stored);
    }

    async updateByParams(messageId: string, changes: MessageStreamChanges): Promise<Result<boolean, AppError>> {
        const idx = this.overlay.findIndex((m) => m.id === messageId);
        if (idx >= 0) {
            const existing = this.overlay[idx]!;
            this.overlay[idx] = {
                ...existing,
                ...(changes.content !== undefined ? { content: changes.content } : {}),
                ...(changes.usage !== undefined ? { usage: changes.usage } : {}),
                ...(changes.extra !== undefined ? { extra: changes.extra } : {}),
            };
            return Result.ok(true);
        }
        return Result.ok(false);
    }

    hideRange(fromSeq: number, toSeq: number): Promise<Result<number, AppError>> {
        return this.base.hideRange(fromSeq, toSeq);
    }
}
