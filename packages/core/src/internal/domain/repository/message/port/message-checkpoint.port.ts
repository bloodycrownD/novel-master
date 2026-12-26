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

/** `message_checkpoint` 查询条件；字段缺省表示不按该列过滤。 */
export interface MessageCheckpointQuery {
    readonly sessionId?: string;
    readonly messageIds?: ReadonlyArray<string>;
}

/** `message_checkpoint` 删除条件；`sessionId` 必填，`messageIds` 缺省表示删整个会话。 */
export interface MessageCheckpointDeleteQuery {
    readonly sessionId: string;
    readonly messageIds?: ReadonlyArray<string>;
}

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

/** 按会话整批写检查点锚点的参数：目标会话、记录时间与同一树记录。 */
export interface MessageCheckpointSessionInsert {
    readonly sessionId: string;
    readonly createdAtMs: number;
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

    /** 给会话当前全部消息写同一检查点：先 INSERT OR IGNORE 记录行，再按会话消息插锚点行。 */
    insertBySession(input: MessageCheckpointSessionInsert): Promise<Result<void, AppError>>;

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
