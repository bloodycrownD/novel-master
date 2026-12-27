/**
 * SQLite implementation of {@link CheckpointRecordPort}.
 *
 * 检查点快照存 `checkpoint_record`（按 record_hash 主键去重），消息行上的
 * `checkpoint_record_hash` 引用它；解 payload 由调用层或组件完成。
 *
 * @module domain/repo/message-checkpoint/sqlite-checkpoint-record.repository
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CheckpointRecordSql } from "@/internal/generated/sql/message/checkpoint_record.mapper.generated.js";
import type { CheckpointRecordCopyRecord, CheckpointRecordCopySource, CheckpointRecordPort, CheckpointRecordQuery, CheckpointRecordRow } from "../port/checkpoint-record.port.js";
import type { MessageCopyParams } from "../port/message.port.js";
import type { CheckpointPayloadRecord } from "../../../model/message/message-checkpoint.js";
import { BaseRepository } from "../../common/base.repository.js";

/** 检查点搬运用的会话内临时映射：旧 record_hash → 新 record_hash（随消息映射表一起由 copyBySession 删）。 */
const DROP_CHECKPOINT_COPY_HASH_SQL = "DROP TABLE IF EXISTS temp.tmp_checkpoint_copy_hash";
const CREATE_CHECKPOINT_COPY_HASH_SQL = "CREATE TEMP TABLE temp.tmp_checkpoint_copy_hash (old_hash TEXT PRIMARY KEY, new_hash TEXT NOT NULL)";
const DROP_MESSAGE_COPY_MAP_SQL = "DROP TABLE IF EXISTS temp.tmp_message_copy_map";

/** IN 列表每块的变量数上限（≤ 老版 SQLITE_MAX_VARIABLE_NUMBER=999，留余量）。 */
const IN_LIST_MAX_VARS = 900;
const RECORD_CHUNK_SIZE = IN_LIST_MAX_VARS;

function* chunkList(items: ReadonlyArray<string>, chunkSize: number): Generator<ReadonlyArray<string>> {
    for (let offset = 0; offset < items.length; offset += chunkSize) {
        yield items.slice(offset, offset + chunkSize);
    }
}

/** TDBC-backed checkpoint record repository. */
export class SqliteCheckpointRecordRepository extends BaseRepository implements CheckpointRecordPort {
    async insertRecord(record: CheckpointPayloadRecord): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(CheckpointRecordSql.insertRecordIgnore, record);
        return Result.ok(undefined);
    }

    async queryCopySources(fromSessionId: string): Promise<Result<CheckpointRecordCopySource[], AppError>> {
        const rows = await this.tdbcTemplate.query<{ record_hash: string; payload: string }>(CheckpointRecordSql.listCopySources, { fromSessionId });
        return Result.ok(rows.map((row) => ({ recordHash: String(row.record_hash), payload: String(row.payload) })));
    }

    async insertCopyRecords(records: ReadonlyArray<CheckpointRecordCopyRecord>): Promise<Result<void, AppError>> {
        // 空清单也要建表：随后的 copyBySession 无条件 JOIN 本表（空表 JOIN 出零行），缺表直接报 no such table。
        await this.tdbcTemplate.execute(DROP_CHECKPOINT_COPY_HASH_SQL, {});
        await this.tdbcTemplate.execute(CREATE_CHECKPOINT_COPY_HASH_SQL, {});
        if (records.length > 0) {
            for (const { record } of records) {
                await this.tdbcTemplate.execute(CheckpointRecordSql.insertRecordIgnore, record);
            }
            await this.tdbcTemplate.insertMultiValues(CheckpointRecordSql.insertCopyHashes, records.map(({ oldHash, record }) => [oldHash, record.recordHash]));
        }
        return Result.ok(undefined);
    }

    async copyBySession(params: MessageCopyParams): Promise<Result<number, AppError>> {
        const copied = await this.tdbcTemplate.execute(CheckpointRecordSql.copyBySession, { fromSessionId: params.fromSessionId, toSessionId: params.toSessionId });
        await this.tdbcTemplate.execute(DROP_CHECKPOINT_COPY_HASH_SQL, {});
        await this.tdbcTemplate.execute(DROP_MESSAGE_COPY_MAP_SQL, {});
        return Result.ok(Number(copied.changes));
    }

    async queryRecordsByParams(params: CheckpointRecordQuery): Promise<Result<CheckpointRecordRow[], AppError>> {
        const rows: CheckpointRecordRow[] = [];
        for (const chunk of chunkList(params.recordHashes, RECORD_CHUNK_SIZE)) {
            const result = await this.tdbcTemplate.query<{ record_hash: string; payload: string }>(CheckpointRecordSql.queryRecordsByParams, { recordHashes: chunk });
            for (const row of result) {
                rows.push({ recordHash: String(row.record_hash), payload: String(row.payload) });
            }
        }
        return Result.ok(rows);
    }

    async listAliveRecordHashes(): Promise<Result<ReadonlySet<string>, AppError>> {
        const rows = await this.tdbcTemplate.query<{ record_hash: string }>(CheckpointRecordSql.listAliveRecordHashes, {});
        return Result.ok(new Set(rows.map((row) => String(row.record_hash))));
    }

    async deleteRecordsNotReferenced(): Promise<Result<number, AppError>> {
        const result = await this.tdbcTemplate.execute(CheckpointRecordSql.deleteRecordsNotReferenced, {});
        return Result.ok(result.changes);
    }
}
