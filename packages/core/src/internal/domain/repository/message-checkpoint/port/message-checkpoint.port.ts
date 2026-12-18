/**
 * Message checkpoint repository port.
 *
 * 紧凑记录形态：锚点表 `message_checkpoint` 每条消息一行、只记 record_hash；
 * 「树状态 → 版本号列表」存 `checkpoint_record`（payload 由
 * {@link CheckpointPayload} 编解码，同一棵树只存一份记录）。
 * 恢复按记录里的路径进行，没有 entry 指针表。
 *
 * @module domain/repo/message-checkpoint/message-checkpoint.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { CheckpointPayloadRecord } from "../../../model/message-checkpoint/message-checkpoint.js";

/** Input for inserting a checkpoint (anchor + record rows, replaces the anchor). */
export interface MessageCheckpointInsertInput {
    readonly sessionId: string;
    readonly messageId: string;
    readonly createdAtMs: number;
    /** 树状态记录：锚点行写 recordHash、记录行 INSERT OR IGNORE payload。 */
    readonly record: CheckpointPayloadRecord;
}

/**
 * Persistence for `message_checkpoint` anchors and `checkpoint_record` rows.
 */
export interface MessageCheckpointPort {
    /** Returns whether a checkpoint row exists for the message. */
    hasCheckpoint(sessionId: string, messageId: string): Promise<Result<boolean, AppError>>;

    /** Returns whether the session has any message checkpoint rows. */
    hasAnyCheckpointForSession(sessionId: string): Promise<Result<boolean, AppError>>;

    /**
   * 统计给定消息里有 checkpoint 的条数（按 ≤900 变量分块的 `IN (...)` 计数）。
   *
   * 等价性依赖 `message_checkpoint` 每 (session_id, message_id) 至多一行
   * （PK + {@link MessageCheckpointPort.insertCheckpoint} 的替换语义），
   * 所以 `COUNT(*)` 之和恰等于「有 checkpoint 的消息数」——backfill 圈段比对用。
   */
    countCheckpointsForMessages(sessionId: string, messageIds: ReadonlyArray<string>): Promise<Result<number, AppError>>;

    /**
   * 写一条检查点：删旧锚点行 → INSERT OR IGNORE 记录行 → 插新锚点行（替换语义）。
   */
    insertCheckpoint(input: MessageCheckpointInsertInput): Promise<Result<void, AppError>>;

    /**
   * 批量播种 checkpoint（fork/copy 专用：目标 session 全新，无需 DELETE 旧行）。
   *
   * 全部锚点指向**同一条记录**（播种时所有消息共享同一棵树）；记录行
   * INSERT OR IGNORE，锚点行多值 INSERT。比循环调 insertCheckpoint 快一到两个数量级。
   *
   * @param sessionId  目标会话
   * @param messages   要挂 checkpoint 的消息 ID 列表
   * @param record     树状态记录（record 的版本号是 prepareTarget 全局发号播种的目标会话新号）
   * @param createdAtMs 创建时间戳
   */
    seedCheckpoints(sessionId: string, messages: ReadonlyArray<{ readonly id: string }>, record: CheckpointPayloadRecord, createdAtMs: number): Promise<Result<void, AppError>>;

    /**
   * 加载某条消息的记录树：`Map<workplace 相对路径, 版本号>`。
   *
   * 相对路径的绝对化基准由锚点会话在运行时推导（`session_id →
   * /projects/{pid}/sessions/{sid}/workplace`，见 SessionFiles.workplaceRoot），
   * 恢复一律用「锚点会话前缀 + 相对路径」。
   *
   * @returns `null` when no checkpoint exists for the message.
   */
    loadRecordTree(sessionId: string, messageId: string): Promise<Result<Map<string, number> | null, AppError>>;

    /**
   * 列出若干消息记录里的全部相对路径（去重；tail 反解删除候选用）。
   */
    listRecordPathsForMessages(sessionId: string, messageIds: ReadonlyArray<string>): Promise<Result<ReadonlySet<string>, AppError>>;

    /**
   * Finds the message id of the nearest checkpoint at or before `maxSeq`.
   *
   * @returns `null` when no checkpoint exists in range.
   */
    findCheckpointMessageIdAtOrBefore(sessionId: string, maxSeq: number): Promise<Result<string | null, AppError>>;

    /**
   * 找出会话内**最后一个**有 checkpoint 的消息 id（按 `chat_message.seq` 最大）。
   *
   * 「定位首个空窗」的单查询原语——而非从消息尾部逐条 `hasCheckpoint`
   * 倒扫（最坏 M 次 SQL 往返，而这段每轮发送都跑）。
   *
   * @returns `null` when the session has no checkpoint rows at all.
   */
    findLastCheckpointedMessageId(sessionId: string): Promise<Result<string | null, AppError>>;

    /**
   * 存活锚点引用的全部 record_hash（DISTINCT，全表）。
   *
   * 版本清理（version-cleanup）判定「仍被引用」与 checkpoint-record-gc 判定
   * 「孤儿记录」都以本集合为准：孤儿 record（无任何存活锚点引用）不保护任何版本。
   */
    listAliveRecordHashes(): Promise<Result<ReadonlySet<string>, AppError>>;

    /**
   * 存活锚点引用的全部版本号集合（解 record payload 的 version 单键集合）。
   *
   * version-cleanup 的「被引用」真源：孤儿 record（无任何存活锚点引用）的
   * 版本**不在**本集合中——被撤销轮次的版本不因孤儿 record 而免于清理（§3.2
   * 引用口径精确到锚点存活）。按 version 单键匹配（全局 PK 全库唯一）。
   */
    listVersionsReferencedByAliveAnchors(): Promise<Result<ReadonlySet<number>, AppError>>;

    /**
   * checkpoint-record-gc 的删除口：删除无任何存活锚点引用的 `checkpoint_record`
   * 行（NOT IN 存活锚点 DISTINCT record_hash，单语句自包含）。
   *
   * @returns 删除行数
   */
    deleteRecordsNotReferenced(): Promise<Result<number, AppError>>;

    /** Deletes checkpoint rows for the given messages（record 行交 checkpoint-record-gc）。 */
    deleteCheckpointsForMessages(sessionId: string, messageIds: ReadonlyArray<string>): Promise<Result<void, AppError>>;

    /** Deletes all checkpoint rows for a session（record 行交 checkpoint-record-gc）。 */
    deleteCheckpointsForSession(sessionId: string): Promise<Result<void, AppError>>;
}
