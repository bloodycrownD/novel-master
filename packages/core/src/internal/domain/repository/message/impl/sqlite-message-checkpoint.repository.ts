/**
 * SQLite implementation of {@link MessageCheckpointPort}.
 *
 * 锚点行只记 record_hash；树状态存 checkpoint_record.payload。记录行与锚点行
 * 按 record_hash 索引，解 payload 由调用层或组件完成。
 *
 * @module domain/repo/message-checkpoint/sqlite-message-checkpoint.repository
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { MessageCheckpointSql } from "@/internal/generated/sql/message/message_checkpoint.mapper.generated.js";
import type { MessageCheckpointAnchor, MessageCheckpointCopyRecord, MessageCheckpointCopySource, MessageCheckpointDeleteQuery, MessageCheckpointInsertInput, MessageCheckpointPort, MessageCheckpointQuery, MessageCheckpointRecordQuery, MessageCheckpointRecordRow } from "../port/message-checkpoint.port.js";
import type { MessageCopyParams } from "../port/message.port.js";
import { BaseRepository } from "../../common/base.repository.js";

/** 检点搬运用的会话内临时映射：旧 record_hash → 新 record_hash（随消息映射表一起由 copyBySession 删）。 */
const DROP_CHECKPOINT_COPY_HASH_SQL = "DROP TABLE IF EXISTS temp.tmp_checkpoint_copy_hash";
const CREATE_CHECKPOINT_COPY_HASH_SQL = "CREATE TEMP TABLE temp.tmp_checkpoint_copy_hash (old_hash TEXT PRIMARY KEY, new_hash TEXT NOT NULL)";
const DROP_MESSAGE_COPY_MAP_SQL = "DROP TABLE IF EXISTS temp.tmp_message_copy_map";

/** IN 列表每块的变量数上限（≤ 老版 SQLITE_MAX_VARIABLE_NUMBER=999，留余量）。 */
const IN_LIST_MAX_VARS = 900;
const ANCHOR_CHUNK_SIZE = IN_LIST_MAX_VARS - 1;
const RECORD_CHUNK_SIZE = IN_LIST_MAX_VARS;

function* chunkList(items: ReadonlyArray<string>, chunkSize: number): Generator<ReadonlyArray<string>> {
    for (let offset = 0; offset < items.length; offset += chunkSize) {
        yield items.slice(offset, offset + chunkSize);
    }
}

function toAnchor(row: { session_id: string; message_id: string; created_at_ms: number; record_hash: string }): MessageCheckpointAnchor {
    return { sessionId: String(row.session_id), messageId: String(row.message_id), createdAtMs: Number(row.created_at_ms), recordHash: String(row.record_hash) };
}

/** TDBC-backed message checkpoint repository. */
export class SqliteMessageCheckpointRepository extends BaseRepository implements MessageCheckpointPort {
    async queryByParams(params: MessageCheckpointQuery): Promise<Result<MessageCheckpointAnchor[], AppError>> {
        if (params.messageIds === undefined) {
            const rows = await this.tdbcTemplate.query<{ session_id: string; message_id: string; created_at_ms: number; record_hash: string }>(MessageCheckpointSql.queryByParams, { sessionId: params.sessionId });
            return Result.ok(rows.map((row) => toAnchor(row)));
        }
        const anchors: MessageCheckpointAnchor[] = [];
        for (const chunk of chunkList(params.messageIds, ANCHOR_CHUNK_SIZE)) {
            const rows = await this.tdbcTemplate.query<{ session_id: string; message_id: string; created_at_ms: number; record_hash: string }>(MessageCheckpointSql.queryByParams, { sessionId: params.sessionId, messageIds: chunk });
            for (const row of rows) {
                anchors.push(toAnchor(row));
            }
        }
        return Result.ok(anchors);
    }

    async insert(input: MessageCheckpointInsertInput): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(MessageCheckpointSql.insertDeleteAnchor, { sessionId: input.sessionId, messageId: input.messageId });
        await this.tdbcTemplate.execute(MessageCheckpointSql.insertRecordIgnore, input.record);
        await this.tdbcTemplate.execute(MessageCheckpointSql.insertAnchor, { sessionId: input.sessionId, messageId: input.messageId, createdAtMs: input.createdAtMs, recordHash: input.record.recordHash });
        return Result.ok(undefined);
    }

    async insertBatch(inputs: ReadonlyArray<MessageCheckpointInsertInput>): Promise<Result<void, AppError>> {
        if (inputs.length > 0) {
            const seenRecords = new Set<string>();
            for (const input of inputs) {
                if (seenRecords.has(input.record.recordHash)) {
                    continue;
                }
                seenRecords.add(input.record.recordHash);
                await this.tdbcTemplate.execute(MessageCheckpointSql.insertRecordIgnore, input.record);
            }
            const rows = inputs.map((input) => [input.sessionId, input.messageId, input.createdAtMs, input.record.recordHash]);
            await this.tdbcTemplate.insertMultiValues(MessageCheckpointSql.insertBatchAnchors, rows);
        }
        return Result.ok(undefined);
    }

    async queryCopySources(fromSessionId: string): Promise<Result<MessageCheckpointCopySource[], AppError>> {
        const rows = await this.tdbcTemplate.query<{ record_hash: string; payload: string }>(MessageCheckpointSql.listCopySources, { fromSessionId });
        return Result.ok(rows.map((row) => ({ recordHash: String(row.record_hash), payload: String(row.payload) })));
    }

    async insertCopyRecords(records: ReadonlyArray<MessageCheckpointCopyRecord>): Promise<Result<void, AppError>> {
        // 空清单也要建表：随后的 copyBySession 无条件 JOIN 本表（空表 JOIN 出零行），缺表直接报 no such table。
        await this.tdbcTemplate.execute(DROP_CHECKPOINT_COPY_HASH_SQL, {});
        await this.tdbcTemplate.execute(CREATE_CHECKPOINT_COPY_HASH_SQL, {});
        if (records.length > 0) {
            for (const { record } of records) {
                await this.tdbcTemplate.execute(MessageCheckpointSql.insertRecordIgnore, record);
            }
            await this.tdbcTemplate.insertMultiValues(MessageCheckpointSql.insertCopyHashes, records.map(({ oldHash, record }) => [oldHash, record.recordHash]));
        }
        return Result.ok(undefined);
    }

    async copyBySession(params: MessageCopyParams): Promise<Result<number, AppError>> {
        const copied = await this.tdbcTemplate.execute(MessageCheckpointSql.copyBySession, { fromSessionId: params.fromSessionId, toSessionId: params.toSessionId });
        await this.tdbcTemplate.execute(DROP_CHECKPOINT_COPY_HASH_SQL, {});
        await this.tdbcTemplate.execute(DROP_MESSAGE_COPY_MAP_SQL, {});
        return Result.ok(Number(copied.changes));
    }

    async queryRecordsByParams(params: MessageCheckpointRecordQuery): Promise<Result<MessageCheckpointRecordRow[], AppError>> {
        const rows: MessageCheckpointRecordRow[] = [];
        for (const chunk of chunkList(params.recordHashes, RECORD_CHUNK_SIZE)) {
            const result = await this.tdbcTemplate.query<{ record_hash: string; payload: string }>(MessageCheckpointSql.queryRecordsByParams, { recordHashes: chunk });
            for (const row of result) {
                rows.push({ recordHash: String(row.record_hash), payload: String(row.payload) });
            }
        }
        return Result.ok(rows);
    }

    async listAliveRecordHashes(): Promise<Result<ReadonlySet<string>, AppError>> {
        const rows = await this.tdbcTemplate.query<{ record_hash: string }>(MessageCheckpointSql.listAliveRecordHashes, {});
        return Result.ok(new Set(rows.map((row) => String(row.record_hash))));
    }

    async findCheckpointMessageIdAtOrBefore(sessionId: string, maxSeq: number): Promise<Result<string | null, AppError>> {
        const rows = await this.tdbcTemplate.query<{ message_id: string }>(MessageCheckpointSql.findCheckpointMessageIdAtOrBefore, { sessionId, maxSeq });
        return Result.ok(rows.length === 0 ? null : String(rows[0]!.message_id));
    }

    async deleteRecordsNotReferenced(): Promise<Result<number, AppError>> {
        const result = await this.tdbcTemplate.execute(MessageCheckpointSql.deleteRecordsNotReferenced, {});
        return Result.ok(result.changes);
    }

    async deleteByParams(params: MessageCheckpointDeleteQuery): Promise<Result<number, AppError>> {
        if (params.messageIds === undefined) {
            const result = await this.tdbcTemplate.execute(MessageCheckpointSql.deleteByParams, { sessionId: params.sessionId });
            return Result.ok(result.changes);
        }
        let changes = 0;
        for (const chunk of chunkList(params.messageIds, ANCHOR_CHUNK_SIZE)) {
            const result = await this.tdbcTemplate.execute(MessageCheckpointSql.deleteByParams, { sessionId: params.sessionId, messageIds: chunk });
            changes += result.changes;
        }
        return Result.ok(changes);
    }
}
