/**
 * 用量账本写口。
 *
 * @module domain/manager/usage/usage-record.manager
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { UsageRecord } from "@/internal/domain/component/usage/usage-record-builder.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/** 给已落库的模型消息记用量账本；账本只增不删，和写消息分开。 */
export class UsageRecordManager extends BaseManager {
    protected readonly row = "usageRecordManager";

    private get messageRepository() { return this.container.get("messageRepository"); }
    private get usageRecordRepository() { return this.container.get("usageRecordRepository"); }

    /** 消息上没有 token 真值、或消息已不存在时不记。 */
    async record(messageId: string, providerId: string | null): Promise<Result<void, AppError>> {
        const found = await this.messageRepository.queryById(messageId);
        if (!found.ok) {
            return Result.err(found.error);
        }
        const record = found.value == null ? null : UsageRecord.buildFromMessage(found.value, providerId);
        if (record != null) {
            const recorded = await this.usageRecordRepository.insert(record);
            return recorded.ok ? Result.ok(undefined) : Result.err(recorded.error);
        }
        return Result.ok(undefined);
    }
}
