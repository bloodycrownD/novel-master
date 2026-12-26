/**
 * Chat message repository port.
 *
 * @module domain/repo/chat/message.port
 */

import type { MessageQuery } from "@/api/model/message/message-query.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { StoredNovelMasterChatMessage, MessageAttachment, MessageContent } from "@/api/model/message/message.js";
import type { MessageExtra } from "@/api/model/message/message-extra.js";
import type { MessageUsage } from "@/api/model/message/message-usage.js";

/** `chat_message` 查询条件：字段都可省略，传了才作为 WHERE 条件。 */

/** 消息行的选择性更新：给了哪个字段就写哪个。 */
export interface MessageChanges {
    readonly content?: MessageContent;
    readonly hidden?: boolean;
    readonly attachments?: readonly MessageAttachment[] | null;
    readonly provider?: string | null;
    readonly modelName?: string | null;
    /** 给了就写用量 / 耗时列；null 清空这些列。 */
    readonly usage?: MessageUsage | null;
    /** 给了就整列覆盖 `extra_json`。 */
    readonly extra?: MessageExtra;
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

/** 会话复制 / 分叉搬消息的参数：来源 / 目标会话，可选只搬 `seq <= toSeq`。 */
export interface MessageCopyParams {
    readonly fromSessionId: string;
    readonly toSessionId: string;
    readonly toSeq?: number;
}

/**
 * Persistence for `chat_message` rows：只做 SQL 与行转换，不解析业务语义。
 *
 * 批量写 `insertBatch` 接受方法级可选 `hooks`，**不塞构造器**：注入方按调用点决定
 * 是否可中断，repository 实例本身保持无状态（同连接可能同时服务可中断与不可中断的调用方）。
 */
export interface MessagePort {
    /** 按条件查存储行（全列）；`descending: true` 按 seq 降序，否则升序。ids 传空数组返回空列表。 */
    queryByParams(params: MessageQuery): Promise<Result<StoredNovelMasterChatMessage[], AppError>>;

    /** 按 id 取一行；不存在返回 null。 */
    queryById(id: string): Promise<Result<StoredNovelMasterChatMessage | null, AppError>>;

    /** 会话里 model_name 相同、带 usage、未隐藏的最新一条助手消息（seq 最大）；没有返回 null。 */
    queryLatestWithUsage(sessionId: string, modelName: string): Promise<Result<StoredNovelMasterChatMessage | null, AppError>>;

    /** 会话内最大 seq；空会话返回 0（发号由调用方 +1）。 */
    maxSeqBySession(sessionId: string): Promise<Result<number, AppError>>;

    insert(message: StoredNovelMasterChatMessage): Promise<Result<void, AppError>>;

    insertBatch(messages: readonly StoredNovelMasterChatMessage[]): Promise<Result<void, AppError>>;

    /** 把来源会话消息整批复制到目标会话（SQL 内生成新 id、seq 保留；给了 toSeq 只复制 `seq <= toSeq`）；返回复制行数。 */
    copyBySession(params: MessageCopyParams): Promise<Result<number, AppError>>;

    /** 按 id 选择性更新：给了哪个字段就写哪个；返回是否改到行。 */
    updateByParams(id: string, changes: MessageChanges): Promise<Result<boolean, AppError>>;

    /** 按 seq 区间 CAS 更新隐藏状态；返回受影响行数。 */
    updateHiddenBySeqRange(sessionId: string, update: MessageHiddenRangeUpdate): Promise<Result<number, AppError>>;

    /** 按条件删除；返回删除行数。条件全空时不做任何删除。 */
    deleteByParams(params: MessageDeleteQuery): Promise<Result<number, AppError>>;
}
