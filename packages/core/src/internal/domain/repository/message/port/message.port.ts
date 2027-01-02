/**
 * Chat message repository port.
 *
 * @module domain/repo/chat/message.port
 */

import type { MessageQuery } from "@/api/model/message/message-query.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { NovelMasterChatMessage } from "@/api/model/message/message.js";
import type { MessageChanges } from "@/api/model/message/message-changes.js";

/** `chat_message` 查询条件：字段都可省略，传了才作为 WHERE 条件。 */

/** 区间隐藏更新：把 [fromSeq, toSeq] 内当前状态不等于 hidden 的行改成 hidden，返回改了几行。 */
export interface MessageHiddenRangeUpdate {
    readonly fromSeq: number;
    readonly toSeq: number;
    readonly hidden: boolean;
}

/** 会话最后一条消息的发号与快照截断点。 */
export interface MessageTail {
    readonly seq: number;
    readonly snapshotVersion: string | null;
}

/** 会话消息快照的一个截断点（空串已排除：回滚到空快照是清空，不需要保留任何版本）。 */
export interface MessageSnapshotCut {
    readonly sessionId: string;
    readonly projectId: string;
    readonly cut: string;
}

/** `chat_message` 删除条件：字段都可省略，传了才作为 DELETE 条件。 */
export interface MessageDeleteQuery {
    readonly id?: string;
    readonly sessionId?: string;
    /** 从这个序号起（含）。 */
    readonly fromSeq?: number;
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
    queryByParams(params: MessageQuery): Promise<Result<NovelMasterChatMessage[], AppError>>;

    /** 按同样的条件数行数（SQL 里 COUNT，不拉行）；ids 传空数组得 0。 */
    countByParams(params: MessageQuery): Promise<Result<number, AppError>>;

    /** 按 id 取一行；不存在返回 null。 */
    queryById(id: string): Promise<Result<NovelMasterChatMessage | null, AppError>>;

    /** 会话最后一条消息的序号与快照截断点；空会话返回 null。 */
    queryLastBySession(sessionId: string): Promise<Result<MessageTail | null, AppError>>;

    /** 带非空快照消息的会话，取其全部不重复截断点（版本清理用）。 */
    listSnapshotCuts(): Promise<Result<ReadonlyArray<MessageSnapshotCut>, AppError>>;

    insert(message: NovelMasterChatMessage): Promise<Result<void, AppError>>;

    insertBatch(messages: readonly NovelMasterChatMessage[]): Promise<Result<void, AppError>>;

    /** 把来源会话消息整批复制到目标会话（SQL 内生成新 id、seq 保留；给了 toSeq 只复制 `seq <= toSeq`）；返回复制行数。 */
    copyBySession(params: MessageCopyParams): Promise<Result<number, AppError>>;

    /** 按 id 选择性更新：给了哪个字段就写哪个；返回是否改到行。 */
    updateByParams(id: string, changes: MessageChanges): Promise<Result<boolean, AppError>>;

    /** 清空会话内所有消息行的快照截断点；返回改到的行数。 */
    clearSnapshotVersionsBySession(sessionId: string): Promise<Result<number, AppError>>;

    /** 按 seq 区间 CAS 更新隐藏状态；返回受影响行数。 */
    updateHiddenBySeqRange(sessionId: string, update: MessageHiddenRangeUpdate): Promise<Result<number, AppError>>;

    /** 按锚点序号一刀切：锚点之前的行隐藏、从锚点起的行可见；返回改到的行数。 */
    updateHiddenByAnchorSeq(sessionId: string, seq: number): Promise<Result<number, AppError>>;

    /** 按条件删除；返回删除行数。条件全空时不做任何删除。 */
    deleteByParams(params: MessageDeleteQuery): Promise<Result<number, AppError>>;
}
