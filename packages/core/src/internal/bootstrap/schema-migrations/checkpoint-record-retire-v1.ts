/**
 * `checkpoint-record-retire-v1`：快照记录表退役，消息行改记截断点 `snapshot_version`。
 *
 * 步骤：版本号补零 → 加 snapshot_version 列 → 按旧记录 payload 算截断点写回消息行 →
 * 删 checkpoint_record 表与 checkpoint_record_hash 列。每步先探测表/列是否存在。
 *
 * @module bootstrap/schema-migrations/checkpoint-record-retire-v1
 */

import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { BootstrapProbeSql } from "@/internal/generated/migration/bootstrap_probe.mapper.generated.js";
import { CheckpointRecordRetireV1Sql } from "@/internal/generated/migration/checkpoint_record_retire_v1.mapper.generated.js";
import { CheckpointPayload } from "@/internal/domain/component/message/checkpoint-payload-codec.js";
import type { SchemaMigration } from "./schema-migration.js";

/** DDL 通道豁免 mapper 的先例（migration-ddl.ts）：ALTER/DROP 语句不进 mapper xml。 */
const ADD_SNAPSHOT_VERSION_SQL = "ALTER TABLE chat_message ADD COLUMN snapshot_version TEXT NULL";
const DROP_CHECKPOINT_RECORD_TABLE_SQL = "DROP TABLE IF EXISTS checkpoint_record";
const DROP_CHECKPOINT_RECORD_HASH_SQL = "ALTER TABLE chat_message DROP COLUMN checkpoint_record_hash";

export const CheckpointRecordRetireV1: SchemaMigration = {
    id: "checkpoint-record-retire-v1",
    async up(tx: TdbcConnection): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        const revisionTables = await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeTable, { tableName: "vfs_revision" });
        if (revisionTables.length > 0) {
            await tdbcTemplate.execute(CheckpointRecordRetireV1Sql.padRevisionNumeric, {});
            await tdbcTemplate.execute(CheckpointRecordRetireV1Sql.padRevisionDigitText, {});
        }
        const entryTables = await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeTable, { tableName: "vfs_entry" });
        if (entryTables.length > 0) {
            await tdbcTemplate.execute(CheckpointRecordRetireV1Sql.padEntryNumeric, {});
            await tdbcTemplate.execute(CheckpointRecordRetireV1Sql.padEntryDigitText, {});
        }
        const messageTables = await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeTable, { tableName: "chat_message" });
        const recordTables = await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeTable, { tableName: "checkpoint_record" });
        if (messageTables.length > 0) {
            const columns = new Set((await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeTableColumns, { tableName: "chat_message" })).map((column) => String(column.name)));
            if (!columns.has("snapshot_version")) {
                await tdbcTemplate.execute(ADD_SNAPSHOT_VERSION_SQL, {});
            }
            if (recordTables.length > 0 && columns.has("checkpoint_record_hash")) {
                const records = await tdbcTemplate.query<{ recordHash: string; payload: string }>(CheckpointRecordRetireV1Sql.listCheckpointRecords, {});
                for (const record of records) {
                    let cut = "";
                    for (const entry of CheckpointPayload.decode(String(record.payload))) {
                        const version = /^\d+$/.test(entry.version) ? entry.version.padStart(20, "0") : entry.version;
                        if (version > cut) {
                            cut = version;
                        }
                    }
                    await tdbcTemplate.execute(CheckpointRecordRetireV1Sql.updateSnapshotVersionByHash, { cut, recordHash: String(record.recordHash) });
                }
            }
            if (columns.has("checkpoint_record_hash")) {
                await tdbcTemplate.execute(DROP_CHECKPOINT_RECORD_HASH_SQL, {});
            }
        }
        if (recordTables.length > 0) {
            await tdbcTemplate.execute(DROP_CHECKPOINT_RECORD_TABLE_SQL, {});
        }
    },
};
