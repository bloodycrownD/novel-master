/**
 * Chat message repository port.
 *
 * @module domain/repo/chat/message.port
 */

import type { LongTaskHooks } from "@/api/common/cancel/abort-scope.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { ChatMessageData, MessageAttachment, MessageContent } from "@/api/model/message/message.js";
import type { MessageUsage } from "../../../model/message/message-usage.js";

/** `chat_message` 查询条件：字段都可省略，传了才作为 WHERE 条件。 */
export interface MessageQuery {
    readonly sessionId?: string;
    readonly ids?: readonly string[];
    readonly role?: string;
    /** undefined 不过滤（含隐藏行）；false 只看未隐藏行；true 只看隐藏行。 */
    readonly hidden?: boolean;
    /** seq >= fromSeq。 */
    readonly fromSeq?: number;
    /** seq <= toSeq。 */
    readonly toSeq?: number;
    /** seq < beforeSeq。 */
    readonly beforeSeq?: number;
    readonly limit?: number;
    readonly offset?: number;
    /** true 按 seq 降序；否则升序。 */
    readonly descending?: boolean;
}

/** 消息行的选择性更新：给了哪个字段就写哪个。 */
export interface MessageChanges {
    readonly content?: MessageContent;
    readonly hidden?: boolean;
    readonly raw?: Record<string, unknown> | null;
    readonly attachments?: readonly MessageAttachment[] | null;
    readonly provider?: string | null;
    readonly providerId?: string | null;
    readonly modelName?: string | null;
    /** 给了就写用量 / 耗时列；null 清空这些列。 */
    readonly usage?: MessageUsage | null;
}

/** 区间隐藏更新的条件与目标状态；`prevHidden` 是 CAS 条件（只改当前等于它的行）。 */
export interface MessageHiddenRangeUpdate {
    readonly fromSeq: number;
    readonly toSeq: number;
    readonly hidden: boolean;
    readonly prevHidden: boolean;
}

/** `chat_message` 删除条件：字段都可省略，传了才作为 DELETE 条件。 */
export interface MessageDeleteQuery {
    readonly id?: string;
    readonly sessionId?: string;
    readonly afterSeq?: number;
}

/**
 * Persistence for `chat_message` rows.
 *
 * 大结果集读 `queryByParams` 与批量写 `insertBatch` 接受方法级可选 `hooks`，
 * **不塞构造器**：注入方按调用点决定是否可中断，repository 实例本身保持无状态
 * （同连接可能同时服务可中断与不可中断的调用方）。
 *
 * 中断语义：分片边界先 `hooks.checkpoint()` 同步判停，命中返回 `Outcome` 的
 * `cancelled` / `replaced` 分支、**不返回半份结果**；`failed` 只装业务失败。
 */
export interface MessagePort {
    /** 按条件查消息，投影固定取全列；`descending: true` 按 seq 降序，否则升序。 */
    queryByParams(params: MessageQuery, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>>;

    /** 按 id 取一行；不存在返回 null。 */
    queryById(id: string): Promise<Result<ChatMessageData | null, AppError>>;

    /** 会话内最大 seq；空会话返回 0（发号由调用方 +1）。 */
    maxSeqBySession(sessionId: string): Promise<Result<number, AppError>>;

    insert(message: ChatMessageData): Promise<Result<void, AppError>>;

    /**
     * 批量写入消息：同一事务内按 200 条分片多次 `conn.batch`；空数组是 no-op
     * （不发出 SQL），方便调用方在不判断长度时直接传入。
     *
     * `hooks.checkpoint` 在分片边界（紧挨既有让路点之前）同步判停：命中时**在
     * 事务闭包内 throw `createAbortError()`** 让 better-sqlite3 整体回滚（平台
     * 协议例外），外层 catch 转回 `Outcome.cancelled` / `replaced`——目标表无本批
     * 残留；外层事务路径（copy/fork）的回滚由外层事务边界负责。
     */
    insertBatch(messages: readonly ChatMessageData[], hooks?: LongTaskHooks): Promise<Outcome<void>>;

    /** 按 id 选择性更新：给了哪个字段就写哪个；返回是否改到行。 */
    updateByParams(id: string, changes: MessageChanges): Promise<Result<boolean, AppError>>;

    /** 按 seq 区间 CAS 更新隐藏状态；返回受影响行数。 */
    updateHiddenBySeqRange(sessionId: string, update: MessageHiddenRangeUpdate): Promise<Result<number, AppError>>;

    /** 按条件删除；返回删除行数。条件全空时不做任何删除。 */
    deleteByParams(params: MessageDeleteQuery): Promise<Result<number, AppError>>;
}
