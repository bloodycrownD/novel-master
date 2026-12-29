/**
 * 用量账本仓储端口（usage_record）。
 *
 * @module domain/repo/usage/usage-record.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { UsageRecord } from "../../../model/usage/usage-record.js";
import type { SessionUsageLastRequest } from "../../../model/chat/usage-stats.js";

/**
 * 账本只写不删：**不提供**任何 delete / 更新方法——删除会话、删除消息、回滚
 * 截尾、清空、删项目都不得触碰本表（账本与内容分离的接口级保证，见
 * usage-record-schema 的模块注释）。
 */
export interface UsageRecordPort {
    /** 追加一行账本记录（单语句 INSERT，天然原子）。 */
    insert(record: UsageRecord): Promise<Result<void, AppError>>;

    /** 会话最新一条账本行（created_at_ms 倒序取首行）；该会话还没有账本行返回 null。 */
    queryLatestBySessionId(sessionId: string): Promise<Result<SessionUsageLastRequest | null, AppError>>;

    /** 会话里 `model_name` 相等、`message_seq` 非空的最新一条账本行（created_at_ms 倒序取首行）；没有返回 null。 */
    queryLatestWithModel(sessionId: string, modelName: string): Promise<Result<SessionUsageLastRequest | null, AppError>>;
}
