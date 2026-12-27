/**
 * Checkpoint record repository port.
 *
 * `checkpoint_record` 存检查点快照本体（payload 编解码见 {@link CheckpointPayload}，
 * 同一棵树只存一份记录）；消息行上的 `chat_message.checkpoint_record_hash` 是指针。
 *
 * @module domain/repo/message-checkpoint/checkpoint-record.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { CheckpointPayloadRecord } from "../../../model/message/message-checkpoint.js";
import type { MessageCopyParams } from "./message.port.js";

/** `checkpoint_record` 查询条件。 */
export interface CheckpointRecordQuery {
    readonly recordHashes: ReadonlyArray<string>;
}

/** `checkpoint_record` 行。 */
export interface CheckpointRecordRow {
    readonly recordHash: string;
    readonly payload: string;
}

/** 会话复制 / 分叉时要重新编码的一条来源记录：旧哈希与其 payload。 */
export interface CheckpointRecordCopySource {
    readonly recordHash: string;
    readonly payload: string;
}

/** 重新编码后的记录与它替换掉的来源哈希。 */
export interface CheckpointRecordCopyRecord {
    readonly oldHash: string;
    readonly record: CheckpointPayloadRecord;
}

/**
 * Persistence for `checkpoint_record` snapshot rows.
 */
export interface CheckpointRecordPort {
    /** 按 hash 幂等写入一条快照记录。 */
    insertRecord(record: CheckpointPayloadRecord): Promise<Result<void, AppError>>;

    /** 取来源会话（限消息映射表内的消息）去重后的检查点记录；依赖 temp.tmp_message_copy_map。 */
    queryCopySources(fromSessionId: string): Promise<Result<CheckpointRecordCopySource[], AppError>>;

    /** 写重新编码后的记录行，并登记「旧哈希 → 新哈希」供 copyBySession 换消息行指针用。 */
    insertCopyRecords(records: ReadonlyArray<CheckpointRecordCopyRecord>): Promise<Result<void, AppError>>;

    /** 按两张映射表把副本消息行的检查点指针换成新哈希，返回改到的消息行数；用完删除消息映射表与哈希映射表。 */
    copyBySession(params: MessageCopyParams): Promise<Result<number, AppError>>;

    /** 条件查询记录行；空 recordHashes 返回空结果。 */
    queryRecordsByParams(params: CheckpointRecordQuery): Promise<Result<CheckpointRecordRow[], AppError>>;

    /** 消息行指针引用的全部 checkpoint_record_hash（DISTINCT，全表）。 */
    listAliveRecordHashes(): Promise<Result<ReadonlySet<string>, AppError>>;

    /** 删除无任何消息行指针引用的记录行，返回删除行数。 */
    deleteRecordsNotReferenced(): Promise<Result<number, AppError>>;
}
