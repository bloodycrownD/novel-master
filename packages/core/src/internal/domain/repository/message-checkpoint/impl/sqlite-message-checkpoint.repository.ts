/**
 * SQLite implementation of {@link MessageCheckpointPort}.
 *
 * 紧凑记录形态：锚点行只记 record_hash；树状态存 checkpoint_record.payload
 * （编解码见 {@link CheckpointPayload}），同一棵树只存一份记录。版本引用由
 * version-cleanup 现算（存活锚点 DISTINCT record_hash → 解 payload 取版本号），
 * record 行的孤儿回收交 checkpoint-record-gc，两件事都不在本仓储。
 *
 * @module domain/repo/message-checkpoint/sqlite-message-checkpoint.repository
 */

import { assert } from "@/api/common/util/assert.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CheckpointPayload, type CheckpointPayloadRecord } from "../../../component/message-checkpoint/checkpoint-payload-codec.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { MessageCheckpointInsertInput, MessageCheckpointPort } from "../port/message-checkpoint.port.js";
import { MessageCheckpointSql } from "@/internal/generated/sql/message-checkpoint/message_checkpoint.mapper.generated.js";

/** 多值 INSERT 每块变量数上限已收进模板层（insertMultiValues，900 同源）。 */

/** IN 列表每块的变量数上限（≤ 老版 SQLITE_MAX_VARIABLE_NUMBER=999，留余量）。 */
const IN_LIST_MAX_VARS = 900;

/**
 * IN 列表分块：每块 ≤ `IN_LIST_MAX_VARS - 1` 个 id（固定变量是本仓三处都带的
 * 1 个 sessionId）⇒ 含 sessionId 每块 ≤900 个绑定变量。块内占位符序列由 mapper
 * 的 `<foreach collection="ids" item="id">` 展开，每块都是**同一种**模板串。
 */
function* chunkIdList(ids: ReadonlyArray<string>): Generator<ReadonlyArray<string>> {
    const chunkSize = Math.max(1, IN_LIST_MAX_VARS - 1);
    for (let offset = 0; offset < ids.length; offset += chunkSize) {
        yield ids.slice(offset, offset + chunkSize);
    }
}

/**
 * TDBC-backed message checkpoint repository.
 */
export class SqliteMessageCheckpointRepository extends BaseRepository implements MessageCheckpointPort {
    /** nm-style: keep-public — MessageCheckpointPort 端口方法（message-checkpoint.port.ts:28）；backfill-baseline-checkpoints.manager 经端口调用，内联会把 SQL 搬进调用层。 */
    async hasCheckpoint(sessionId: string, messageId: string): Promise<Result<boolean, AppError>> {
        const rows = await this.tdbcTemplate.query<{ one: number }>(MessageCheckpointSql.hasCheckpoint, { sessionId, messageId });
        return Result.ok(rows.length > 0);
    }

    /** nm-style: keep-public — 实现 MessageCheckpointPort.hasAnyCheckpointForSession 端口方法；内联会把 SQL 搬进调用层。 */
    async hasAnyCheckpointForSession(sessionId: string): Promise<Result<boolean, AppError>> {
        const rows = await this.tdbcTemplate.query<{ one: number }>(MessageCheckpointSql.hasAnyCheckpointForSession, { sessionId });
        return Result.ok(rows.length > 0);
    }

    /** nm-style: keep-public — 实现 MessageCheckpointPort.countCheckpointsForMessages 端口方法；内联会把分块计数 SQL 搬进调用层。 */
    async countCheckpointsForMessages(sessionId: string, messageIds: ReadonlyArray<string>): Promise<Result<number, AppError>> {
        if (messageIds.length === 0) {
            return Result.ok(0);
        }
        // 分块求和：每条消息至多一行（PK + insertCheckpoint 替换语义），
        // COUNT(*) 即有 checkpoint 的消息数；id 列表来自 chat_message 主键、无重复
        // ⇒ 各块之和 == 整段计数。
        let total = 0;
        for (const chunk of chunkIdList(messageIds)) {
            const rows = await this.tdbcTemplate.query<{ n: number }>(MessageCheckpointSql.countCheckpointsForMessages, { sessionId, ids: chunk });
            // COUNT(*) 恒返回一行；SQLite 下 COUNT 结果是 INTEGER，Number() 安全。
            total += Number(rows[0]!.n);
        }
        return Result.ok(total);
    }

    async insertCheckpoint(input: MessageCheckpointInsertInput): Promise<Result<void, AppError>> {
        // 替换语义 = 删旧锚点行 → INSERT OR IGNORE 记录行 → 插新锚点行。记录行
        // 幂等（同树只存一份），锚点行先删后插保 PK 唯一。
        await this.tdbcTemplate.execute(MessageCheckpointSql.insertCheckpointDeleteCheckpoint, { sessionId: input.sessionId, messageId: input.messageId });
        await this.tdbcTemplate.execute(MessageCheckpointSql.insertRecordIgnore, input.record);
        await this.tdbcTemplate.execute(MessageCheckpointSql.insertCheckpointInsertCheckpoint, {
            sessionId: input.sessionId,
            messageId: input.messageId,
            createdAtMs: input.createdAtMs,
            recordHash: input.record.recordHash,
        });
        return Result.ok(undefined);
    }

    /** nm-style: keep-public — 实现 MessageCheckpointPort.seedCheckpoints 端口方法；ForkCopySeeder 经端口单点调用，内联会把批量 seed SQL 搬进调用层。 */
    async seedCheckpoints(sessionId: string, messages: ReadonlyArray<{ readonly id: string }>, record: CheckpointPayloadRecord, createdAtMs: number): Promise<Result<void, AppError>> {
        if (messages.length !== 0) {
            // 全部锚点指向同一条记录（播种时所有消息共享同一棵树）；记录行幂等。
            await this.tdbcTemplate.execute(MessageCheckpointSql.insertRecordIgnore, record);
            // 多值 INSERT 分块：每 chunk 一条多值 INSERT，往返次数从 O(消息数) 降到
            // O(消息数/块)。块大小按 900 变量上限切（≤999，老版 SQLITE_MAX_VARIABLE_NUMBER 也安全）。
            const checkpointRows = messages.map((m) => [sessionId, m.id, createdAtMs, record.recordHash]);
            await this.tdbcTemplate.insertMultiValues(MessageCheckpointSql.seedCheckpointsInsertCheckpoints, checkpointRows);
        }
        return Result.ok(undefined);
    }

    async loadRecordTree(sessionId: string, messageId: string): Promise<Result<Map<string, number> | null, AppError>> {
        const anchorRows = await this.tdbcTemplate.query<{ record_hash: string }>(MessageCheckpointSql.findRecordHashesByMessageIds, { sessionId, ids: [messageId] });
        if (anchorRows.length === 0) {
            return Result.ok(null);
        }
        const recordHash = String(anchorRows[0]!.record_hash);
        const payloadRows = await this.tdbcTemplate.query<{ payload: string }>(MessageCheckpointSql.findPayloadByHash, { recordHash });
        // 记录行与锚点行同事务写入，「有锚点无记录」只可能来自库外改动——不变量
        // 破坏走 assert（编程错误通道），静默空树会让回滚误判成「删光工作区」。
        assert(payloadRows.length === 1, `checkpoint_record 缺失锚点引用的行: ${recordHash}`);
        const tree = new Map<string, number>();
        for (const entry of CheckpointPayload.decode(String(payloadRows[0]!.payload))) {
            tree.set(entry.path, entry.version);
        }
        return Result.ok(tree);
    }

    /** nm-style: keep-public — 实现 MessageCheckpointPort.listRecordPathsForMessages 端口方法；内联会把分块锚点 hash + payload 双查询搬进调用层。 */
    async listRecordPathsForMessages(sessionId: string, messageIds: ReadonlyArray<string>): Promise<Result<ReadonlySet<string>, AppError>> {
        const paths = new Set<string>();
        for (const chunk of chunkIdList(messageIds)) {
            const anchorRows = await this.tdbcTemplate.query<{ record_hash: string }>(MessageCheckpointSql.findRecordHashesByMessageIds, { sessionId, ids: chunk });
            const hashes = [...new Set(anchorRows.map((row) => String(row.record_hash)))];
            for (let offset = 0; offset < hashes.length; offset += IN_LIST_MAX_VARS) {
                const payloadRows = await this.tdbcTemplate.query<{ payload: string }>(MessageCheckpointSql.findPayloadsByHashes, { hashes: hashes.slice(offset, offset + IN_LIST_MAX_VARS) });
                for (const row of payloadRows) {
                    for (const entry of CheckpointPayload.decode(String(row.payload))) {
                        paths.add(entry.path);
                    }
                }
            }
        }
        return Result.ok(paths);
    }

    async findCheckpointMessageIdAtOrBefore(sessionId: string, maxSeq: number): Promise<Result<string | null, AppError>> {
        const rows = await this.tdbcTemplate.query<{ message_id: string }>(MessageCheckpointSql.findCheckpointMessageIdAtOrBefore, { sessionId, maxSeq });
        return Result.ok(rows.length === 0 ? null : String(rows[0]!.message_id));
    }

    /** nm-style: keep-public — 实现 MessageCheckpointPort.findLastCheckpointedMessageId 端口方法；内联会把查询 SQL 搬进调用层。 */
    async findLastCheckpointedMessageId(sessionId: string): Promise<Result<string | null, AppError>> {
        // 形态照抄 findCheckpointMessageIdAtOrBefore，只是去掉 `cm.seq <= #{maxSeq}`
        // 条件（不拿 Number.MAX_SAFE_INTEGER 顶替——那会把一个巨大数字绑进模板，
        // 且与该方法的语义耦合）。
        const rows = await this.tdbcTemplate.query<{ message_id: string }>(MessageCheckpointSql.findLastCheckpointedMessageId, { sessionId });
        return Result.ok(rows.length === 0 ? null : String(rows[0]!.message_id));
    }

    /** nm-style: keep-public — 实现 MessageCheckpointPort.listAliveRecordHashes 端口方法；内联会把全表 DISTINCT 查询搬进调用层。 */
    async listAliveRecordHashes(): Promise<Result<ReadonlySet<string>, AppError>> {
        const rows = await this.tdbcTemplate.query<{ record_hash: string }>(MessageCheckpointSql.listAliveRecordHashes, {});
        return Result.ok(new Set(rows.map((row) => String(row.record_hash))));
    }

    /** nm-style: keep-public — 实现 MessageCheckpointPort.listVersionsReferencedByAliveAnchors 端口方法；内联会把「hash 集合 → 分块 payload → 解码」三段搬进调用层。 */
    async listVersionsReferencedByAliveAnchors(): Promise<Result<ReadonlySet<number>, AppError>> {
        const alive = await this.listAliveRecordHashes();
        if (!alive.ok) {
            return Result.err(alive.error);
        }
        const hashes = [...alive.value];
        const versions = new Set<number>();
        for (let offset = 0; offset < hashes.length; offset += IN_LIST_MAX_VARS) {
            const payloadRows = await this.tdbcTemplate.query<{ payload: string }>(MessageCheckpointSql.findPayloadsByHashes, { hashes: hashes.slice(offset, offset + IN_LIST_MAX_VARS) });
            for (const row of payloadRows) {
                for (const entry of CheckpointPayload.decode(String(row.payload))) {
                    versions.add(entry.version);
                }
            }
        }
        return Result.ok(versions);
    }

    /** nm-style: keep-public — 实现 MessageCheckpointPort.deleteRecordsNotReferenced 端口方法；checkpoint-record-gc 任务单点调用。 */
    async deleteRecordsNotReferenced(): Promise<Result<number, AppError>> {
        const result = await this.tdbcTemplate.execute(MessageCheckpointSql.deleteRecordsNotReferenced, {});
        return Result.ok(result.changes);
    }

    async deleteCheckpointsForMessages(sessionId: string, messageIds: ReadonlyArray<string>): Promise<Result<void, AppError>> {
        if (messageIds.length === 0) {
            return Result.ok(undefined);
        }
        // 只删锚点行：版本交给 version-cleanup、record 交 checkpoint-record-gc，
        // 两者都由锚点删除链的 service 层在提交后安排，不在本仓储。
        for (const chunk of chunkIdList(messageIds)) {
            await this.tdbcTemplate.execute(MessageCheckpointSql.deleteCheckpointsForMessagesDeleteCheckpoints, { sessionId, ids: chunk });
        }
        return Result.ok(undefined);
    }

    /** nm-style: keep-public — 实现 MessageCheckpointPort.deleteCheckpointsForSession 端口方法；内联会把删除 SQL 搬进调用层。 */
    async deleteCheckpointsForSession(sessionId: string): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(MessageCheckpointSql.deleteCheckpointsForSessionDeleteCheckpoints, { sessionId });
        return Result.ok(undefined);
    }
}
