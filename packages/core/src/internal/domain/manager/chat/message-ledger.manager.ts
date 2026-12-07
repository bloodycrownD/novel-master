/**
 * 消息与账本同事务（message.service.append 的事务体收口）。
 *
 * 记账点（唯一）：带 token 真值的 assistant 消息与账本行同事务落库——
 * chat_message 九列照写不停写（上下文占用 chip 与 session_run_state 依赖
 * 它，那是「会话内容属性」，随会话删），usage_record 另起一行作「账本」
 * （永续，删除链不碰），统计读口改打账本后数字不再随删除归零。
 *
 * @module domain/manager/chat/message-ledger
 */

import type { ChatMessageData } from "@/internal/domain/model/chat/message.js";
import type { UsageRecordInsert } from "@/internal/domain/model/usage/usage-record.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import { SqliteSessionRepository } from "@/internal/domain/repo/chat/impl/sqlite-session.repository.js";
import { SqliteUsageRecordRepository } from "@/internal/domain/repo/usage/impl/sqlite-usage-record.repository.js";

export const MessageLedger = {
    /**
     * 消息行 + 账本行 + 会话 `updated_at_ms` 同事务（**已在事务内**）。
     *
     * 无 token 真值（prompt/completion 皆空）与无 usage 的消息不写账本。
     * 两条分支都在事务内触碰会话 updated_at_ms（会话活动时间 = 列表相对时间
     * 与回退规则的依据；只更新消息所属行，子会话的消息不冒泡到父会话）。
     * 事务内必须用 tx 句柄建仓储：根连接在事务持有连接互斥锁期间不可用
     * （tdbc 驱动 mutex 语义），与 delete() 的多表同事务写法一致。
     */
    async appendInTransaction(tx: TdbcConnection, params: { readonly message: ChatMessageData; readonly usageRecord: UsageRecordInsert | null }): Promise<void> {
        const messages = new SqliteMessageRepository(tx);
        const sessions = new SqliteSessionRepository(tx);
        const { message, usageRecord } = params;
        if (usageRecord == null) {
            await messages.insert(message);
            await sessions.touchUpdatedAt(message.sessionId, message.createdAtMs);
        } else {
            await messages.insert(message);
            await new SqliteUsageRecordRepository(tx).insert(usageRecord);
            await sessions.touchUpdatedAt(message.sessionId, message.createdAtMs);
        }
    },
} as const;
