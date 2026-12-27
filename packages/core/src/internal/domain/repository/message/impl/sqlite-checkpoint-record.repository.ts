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
import type { CheckpointAliveReference, CheckpointRecordPort, CheckpointRecordRow } from "../port/checkpoint-record.port.js";
import type { CheckpointPayloadRecord } from "../../../model/message/message-checkpoint.js";
import { BaseRepository } from "../../common/base.repository.js";

/** TDBC-backed checkpoint record repository. */
export class SqliteCheckpointRecordRepository extends BaseRepository implements CheckpointRecordPort {
    async insertRecord(record: CheckpointPayloadRecord): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(CheckpointRecordSql.insertRecordIgnore, record);
        return Result.ok(undefined);
    }

    async queryById(recordHash: string): Promise<Result<CheckpointRecordRow | null, AppError>> {
        const rows = await this.tdbcTemplate.query<{ record_hash: string; payload: string; snapshot_version: string }>(CheckpointRecordSql.queryById, { recordHash });
        const row = rows[0];
        return Result.ok(row == null ? null : { recordHash: String(row.record_hash), payload: String(row.payload), snapshotVersion: String(row.snapshot_version) });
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
