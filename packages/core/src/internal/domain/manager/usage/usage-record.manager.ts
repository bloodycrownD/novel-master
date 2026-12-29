/**
 * 用量账本写口：给刚落库的模型消耗消息记账。最近请求的读口在 usageRecordRepository。
 *
 * @module domain/manager/usage/usage-record.manager
 */
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { UsageRecord, type UsageRecordSource } from "@/internal/domain/model/usage/usage-record.js";
import type { NovelMasterChatMessage } from "@/api/model/message/message.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/** 给已落库的模型消息记用量账本；账本只增不删，和写消息分开。 */
export class UsageRecordManager extends BaseManager {
    protected readonly row = "usageRecordManager";

    private get usageRecordRepository() { return this.container.get("usageRecordRepository"); }

    /**
     * 入账条件（与统计口径 USAGE_NOT_NULL_SQL 同源）：assistant 消息，且 prompt / completion 至少一侧有 token 真值。
     * 无 token 真值的请求（三方网关不给 usage、非流式无上报）不入账本；调用方交来的是刚落库的那条消息，不按 id 回读。
     */
    async record(message: NovelMasterChatMessage, source: UsageRecordSource): Promise<Result<void, AppError>> {
        const usage = message.usage;
        if (message.role !== "assistant" || usage == null || (usage.promptTokens == null && usage.completionTokens == null)) {
            return Result.ok(undefined);
        }
        const recorded = await this.usageRecordRepository.insert(new UsageRecord(usage, message, source));
        return recorded.ok ? Result.ok(undefined) : Result.err(recorded.error);
    }
}
