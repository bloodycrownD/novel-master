/**
 * In-memory overlay on a chat session: reads base visible history, appends only to RAM.
 *
 * Used by {@link runRunAgentAction} so event-triggered agents do not persist turns.
 *
 * @module domain/manager/agent/ephemeral-overlay-agent-session
 */

import type { AgentSession } from "./chat-agent-session.manager.js";
import { AgentSessionMessageBuilder } from "@/internal/domain/component/agent/agent-session-message.builder.js";
import type { NovelMasterChatMessage, StoredNovelMasterChatMessage } from "@/api/model/message/message.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { MessageCompleteChanges } from "@/internal/domain/manager/message/message.manager.js";

/**
 * {@link AgentSession} that lists base + overlay messages; {@link append} never hits SQLite.
 */
export class EphemeralOverlayAgentSession {
    private readonly overlay: StoredNovelMasterChatMessage[] = [];
    private nextSeq = 1_000_000_000;

    /** 工作区 / KKV 归属透传 base——overlay 不改变归属，构造期绑定（base 的归属 id 是构造固定的 readonly 字段，值恒等）。 */
    readonly workplaceScopeSessionId: string;
    readonly kkvScopeSessionId: string;

    constructor(private readonly base: AgentSession, readonly sessionId: string) {
        this.workplaceScopeSessionId = base.workplaceScopeSessionId;
        this.kkvScopeSessionId = base.kkvScopeSessionId;
    }

    async list(): Promise<readonly StoredNovelMasterChatMessage[]> {
        const base = await this.base.list();
        return [...base, ...this.overlay];
    }

    async append(message: NovelMasterChatMessage): Promise<Result<StoredNovelMasterChatMessage, AppError>> {
        const seq = this.nextSeq++;
        const stored = AgentSessionMessageBuilder.build({ sessionId: this.sessionId, id: `ephemeral-${seq}`, seq, message });
        this.overlay.push(stored);
        return Result.ok(stored);
    }

    async begin(message: NovelMasterChatMessage): Promise<Result<StoredNovelMasterChatMessage, AppError>> {
        const seq = this.nextSeq++;
        const stored = AgentSessionMessageBuilder.build({ sessionId: this.sessionId, id: `ephemeral-${seq}`, seq, message });
        this.overlay.push(stored);
        return Result.ok(stored);
    }

    async complete(messageId: string, changes: MessageCompleteChanges): Promise<Result<boolean, AppError>> {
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

    async updateByParams(messageId: string, changes: MessageCompleteChanges): Promise<Result<boolean, AppError>> {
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
