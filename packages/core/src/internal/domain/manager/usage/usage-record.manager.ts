/**
 * 用量账本写口与最近请求读口。
 *
 * @module domain/manager/usage/usage-record.manager
 */

import type { Row } from "@/api/driver/tdbc.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { UsageRecord, type UsageRecordSource } from "@/internal/domain/component/usage/usage-record-builder.js";
import type { SessionUsageLastRequest } from "@/internal/domain/model/chat/usage-stats.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/** 给已落库的模型消息记用量账本；账本只增不删，和写消息分开。 */
export class UsageRecordManager extends BaseManager {
    protected readonly row = "usageRecordManager";

    private get messageRepository() { return this.container.get("messageRepository"); }
    private get usageRecordRepository() { return this.container.get("usageRecordRepository"); }

    /** 消息上没有 token 真值、或消息已不存在时不记。 */
    async record(messageId: string, source: UsageRecordSource): Promise<Result<void, AppError>> {
        const found = await this.messageRepository.queryById(messageId);
        if (!found.ok) {
            return Result.err(found.error);
        }
        const record = found.value == null ? null : UsageRecord.buildFromMessage(found.value, source);
        if (record != null) {
            const recorded = await this.usageRecordRepository.insert(record);
            return recorded.ok ? Result.ok(undefined) : Result.err(recorded.error);
        }
        return Result.ok(undefined);
    }

    /** 会话最近一次请求：账本里该会话落库时刻最新的一行；还没有账本行回 null。 */
    async lastRequest(sessionId: string): Promise<Result<SessionUsageLastRequest | null, AppError>> {
        const found = await this.usageRecordRepository.queryLatestBySessionId(sessionId);
        if (!found.ok) {
            return Result.err(found.error);
        }
        const row: Row | null = found.value;
        if (row != null) {
            return Result.ok({
                // 账本行自带消息 seq 快照；异常缺省按 0（展示层不消费 seq）。
                seq: Number(row.message_seq ?? 0),
                modelName: row.model_name == null ? null : String(row.model_name),
                provider: row.provider == null ? null : String(row.provider),
                promptTokens: Number(row.prompt_tokens ?? 0),
                completionTokens: Number(row.completion_tokens ?? 0),
                cacheReadTokens: row.cache_read_tokens == null ? null : Number(row.cache_read_tokens),
                cacheCreationTokens: row.cache_creation_tokens == null ? null : Number(row.cache_creation_tokens),
                atMs: Number(row.created_at_ms),
            });
        }
        return Result.ok(null);
    }
}
