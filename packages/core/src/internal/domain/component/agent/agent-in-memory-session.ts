/**
 * In-memory agent session (tests).
 *
 * @module domain/component/agent/agent-in-memory-session
 */

import { Random } from "@/api/common/util/random.js";
import { AgentSessionMessageBuilder } from "@/internal/domain/component/agent/agent-session-message.builder.js";
import type { NovelMasterChatMessage, StoredNovelMasterChatMessage, MessageContent } from "@/api/model/message/message.js";
import type { MessageUsage } from "@/api/model/message/message-usage.js";
import type { MessageExtra } from "@/api/model/message/message-extra.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";

type InMemoryCompleteChanges = {
    content?: MessageContent;
    usage?: MessageUsage;
    extra?: MessageExtra;
};

/**
 * Ephemeral session storing messages in memory.
 */
export class InMemoryAgentSession {
    private readonly messages: StoredNovelMasterChatMessage[] = [];
    private seq = 0;

    constructor(readonly sessionId = "in-memory", readonly workplaceScopeSessionId = sessionId, readonly kkvScopeSessionId = sessionId) {}

    async list(): Promise<readonly StoredNovelMasterChatMessage[]> {
        return this.messages.filter((m) => !m.hidden);
    }

    /** 追加一条内存消息（由内存会话补齐存储字段）；内存实现永不失败，恒 Ok。 */
    async append(message: NovelMasterChatMessage): Promise<Result<StoredNovelMasterChatMessage, AppError>> {
        this.seq += 1;
        const stored = AgentSessionMessageBuilder.build({ sessionId: this.sessionId, id: Random.uuid(), seq: this.seq, message });
        this.messages.push(stored);
        return Result.ok(stored);
    }

    async begin(message: NovelMasterChatMessage): Promise<Result<StoredNovelMasterChatMessage, AppError>> {
        this.seq += 1;
        const stored = AgentSessionMessageBuilder.build({ sessionId: this.sessionId, id: Random.uuid(), seq: this.seq, message });
        this.messages.push(stored);
        return Result.ok(stored);
    }

    async complete(messageId: string, changes: InMemoryCompleteChanges): Promise<Result<boolean, AppError>> {
        const idx = this.messages.findIndex((m) => m.id === messageId);
        if (idx < 0) {
            return Result.ok(false);
        }
        const existing = this.messages[idx]!;
        this.messages[idx] = {
            ...existing,
            ...(changes.content !== undefined ? { content: changes.content } : {}),
            ...(changes.usage !== undefined ? { usage: changes.usage } : {}),
            ...(changes.extra !== undefined ? { extra: changes.extra } : {}),
        };
        return Result.ok(true);
    }

    async updateByParams(messageId: string, changes: {content?: MessageContent; usage?: MessageUsage; extra?: MessageExtra}): Promise<Result<boolean, AppError>> {
        const idx = this.messages.findIndex((m) => m.id === messageId);
        if (idx < 0) {
            return Result.ok(false);
        }
        const existing = this.messages[idx]!;
        this.messages[idx] = {
            ...existing,
            ...(changes.content !== undefined ? { content: changes.content } : {}),
            ...(changes.usage !== undefined ? { usage: changes.usage } : {}),
            ...(changes.extra !== undefined ? { extra: changes.extra } : {}),
        };
        return Result.ok(true);
    }

    async hideRange(fromSeq: number, toSeq: number): Promise<Result<number, AppError>> {
        let count = 0;
        for (let i = 0; i < this.messages.length; i++) {
            const m = this.messages[i]!;
            if (m.seq >= fromSeq && m.seq <= toSeq && !m.hidden) {
                this.messages[i] = { ...m, hidden: true };
                count += 1;
            }
        }
        return Result.ok(count);
    }

    async truncateAfterMessage(afterMessageId: string | null): Promise<Result<void, AppError>> {
        if (afterMessageId == null) {
            this.messages.length = 0;
            this.seq = 0;
            return Result.ok(undefined);
        }
        const idx = this.messages.findIndex((m) => m.id === afterMessageId);
        if (idx < 0) {
            return Result.ok(undefined);
        }
        this.messages.splice(idx + 1);
        return Result.ok(undefined);
    }

    /** All messages including hidden (tests). */
    /** nm-style: keep-public — 测试读取含 hidden 的完整消息列表。 */
    allMessages(): readonly StoredNovelMasterChatMessage[] {
        return [...this.messages];
    }
}
