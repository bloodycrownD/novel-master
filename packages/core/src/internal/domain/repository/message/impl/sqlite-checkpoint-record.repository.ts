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
import type { CheckpointAliveReference, CheckpointRecordPort, CheckpointRecordQuery, CheckpointRecordRow } from "../port/checkpoint-record.port.js";
import type { CheckpointPayloadRecord } from "../../../model/message/message-checkpoint.js";
import { BaseRepository } from "../../common/base.repository.js";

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

    async listAliveReferences(): Promise<Result<CheckpointAliveReference[], AppError>> {
        const rows = await this.tdbcTemplate.query<{ record_hash: string; session_id: string; project_id: string; payload: string }>(CheckpointRecordSql.listAliveRecordHashes, {});
        return Result.ok(rows.map((row) => ({ recordHash: String(row.record_hash), sessionId: String(row.session_id), projectId: String(row.project_id), payload: String(row.payload) })));
    }

    async deleteRecordsNotReferenced(): Promise<Result<number, AppError>> {
        const result = await this.tdbcTemplate.execute(CheckpointRecordSql.deleteRecordsNotReferenced, {});
        return Result.ok(result.changes);
    }
}
