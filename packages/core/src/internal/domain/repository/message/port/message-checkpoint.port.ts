/**
 * Message checkpoint repository port.
 *
 * 锚点表 `message_checkpoint` 每条消息一行、只记 record_hash；树状态存
 * `checkpoint_record`（payload 编解码见 {@link CheckpointPayload}，同一棵树只存一份记录）。
 *
 * @module domain/repo/message-checkpoint/message-checkpoint.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { CheckpointPayloadRecord } from "../../../model/message/message-checkpoint.js";
import type { MessageCopyParams } from "./message.port.js";

/** `message_checkpoint` 查询条件；字段缺省表示不按该列过滤。 */
export interface MessageCheckpointQuery {
    readonly sessionId?: string;
    readonly messageIds?: ReadonlyArray<string>;
}

/** `message_checkpoint` 删除条件：给了 `sessionId` 删该会话（可用 `messageIds` 收窄）；不给 `sessionId` 时必须给 `messageIds`。 */
export type MessageCheckpointDeleteQuery = { readonly sessionId: string; readonly messageIds?: ReadonlyArray<string> } | { readonly sessionId?: undefined; readonly messageIds: ReadonlyArray<string> };

/** `message_checkpoint` 行。 */
export interface MessageCheckpointAnchor {
    readonly sessionId: string;
    readonly messageId: string;
    readonly createdAtMs: number;
    readonly recordHash: string;
}

/** `checkpoint_record` 查询条件。 */
export interface MessageCheckpointRecordQuery {
    readonly recordHashes: ReadonlyArray<string>;
}

/** `checkpoint_record` 行。 */
export interface MessageCheckpointRecordRow {
    readonly recordHash: string;
    readonly payload: string;
}

/** Input for inserting a checkpoint (anchor + record rows, replaces the anchor). */
export interface MessageCheckpointInsertInput {
    readonly sessionId: string;
    readonly messageId: string;
    readonly createdAtMs: number;
    /** 树状态记录：锚点行写 recordHash、记录行 INSERT OR IGNORE payload。 */
    readonly record: CheckpointPayloadRecord;
}

/** 会话复制 / 分叉时要重新编码的一条来源记录：旧哈希与其 payload。 */
export interface MessageCheckpointCopySource {
    readonly recordHash: string;
    readonly payload: string;
}

/** 重新编码后的记录与它替换掉的来源哈希。 */
export interface MessageCheckpointCopyRecord {
    readonly oldHash: string;
    readonly record: CheckpointPayloadRecord;
}

/**
 * Persistence for `message_checkpoint` anchors and `checkpoint_record` rows.
 */
export interface MessageCheckpointPort {
    /** 条件查询锚点行；`messageIds` 提供空数组时返回空结果。 */
    queryByParams(params: MessageCheckpointQuery): Promise<Result<MessageCheckpointAnchor[], AppError>>;

    /** 写一条检查点：删旧锚点行 → INSERT OR IGNORE 记录行 → 插新锚点行（替换语义）。 */
    insert(input: MessageCheckpointInsertInput): Promise<Result<void, AppError>>;

    /** 批量播种锚点：所有输入共享同一记录时可只写一份记录，空数组为无操作。 */
    insertBatch(inputs: ReadonlyArray<MessageCheckpointInsertInput>): Promise<Result<void, AppError>>;

    /** 取来源会话（限消息映射表内的消息）去重后的检查点记录；依赖 temp.tmp_message_copy_map。 */
    queryCopySources(fromSessionId: string): Promise<Result<MessageCheckpointCopySource[], AppError>>;

    /** 写重新编码后的记录行，并登记「旧哈希 → 新哈希」供 copyBySession 换锚点行用。 */
    insertCopyRecords(records: ReadonlyArray<MessageCheckpointCopyRecord>): Promise<Result<void, AppError>>;

    /** 按两张映射表搬锚点行，返回搬动行数；用完删除消息映射表与哈希映射表。 */
    copyBySession(params: MessageCopyParams): Promise<Result<number, AppError>>;

    /** 条件查询记录行；空 recordHashes 返回空结果。 */
    queryRecordsByParams(params: MessageCheckpointRecordQuery): Promise<Result<MessageCheckpointRecordRow[], AppError>>;

    /** 存活锚点引用的全部 record_hash（DISTINCT，全表）。 */
    listAliveRecordHashes(): Promise<Result<ReadonlySet<string>, AppError>>;

    /** 查找 maxSeq 及之前最近的检查点消息 id；不存在返回 null。 */
    findCheckpointMessageIdAtOrBefore(sessionId: string, maxSeq: number): Promise<Result<string | null, AppError>>;

    /** 删除无任何存活锚点引用的记录行，返回删除行数。 */
    deleteRecordsNotReferenced(): Promise<Result<number, AppError>>;

    /** 条件删除锚点行，返回删除行数；`messageIds` 提供空数组时为无操作。 */
    deleteByParams(params: MessageCheckpointDeleteQuery): Promise<Result<number, AppError>>;
}
