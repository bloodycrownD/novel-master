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

/** `checkpoint_record` 行。 */
export interface CheckpointRecordRow {
    readonly recordHash: string;
    readonly payload: string;
    /** 记这份快照时工作区里最大的版本号；回滚到这份快照 = 删掉比它新的版本。 */
    readonly snapshotVersion: string;
}

/** 存活检查点引用（路径感知清理口径）：一条消息行指针 + 所属会话项目 + 记录 payload。 */
export interface CheckpointAliveReference {
    readonly recordHash: string;
    readonly sessionId: string;
    readonly projectId: string;
    readonly payload: string;
}

/**
 * Persistence for `checkpoint_record` snapshot rows.
 */
export interface CheckpointRecordPort {
    /** 按 hash 幂等写入一条快照记录。 */
    insertRecord(record: CheckpointPayloadRecord): Promise<Result<void, AppError>>;

    /** 按主键取一条记录行；不存在返回 null。 */
    queryById(recordHash: string): Promise<Result<CheckpointRecordRow | null, AppError>>;

    /**
     * 消息行指针引用的全部存活检查点来源（DISTINCT record+session）：带 session_id / project_id / payload，
     * 供版本清理按「同会话 workplace 绝对路径 + 版本号」成对匹配引用，不跨会话误保活也不漏保活。
     */
    listAliveReferences(): Promise<Result<CheckpointAliveReference[], AppError>>;

    /** 删除无任何消息行指针引用的记录行，返回删除行数。 */
    deleteRecordsNotReferenced(): Promise<Result<number, AppError>>;
}
