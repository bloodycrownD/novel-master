/**
 * `checkpoint-record-snapshot-version-v1`：给快照表补 `snapshot_version` 列——记一份快照时
 * 工作区里最大的版本号。回滚到一份快照 = 删掉比它新的版本，所以必须有这一列当截断点。
 * 老快照行留空串。列已经在了（新库由建表语句直接建出来）就什么都不做。
 *
 * @module bootstrap/schema-migrations/checkpoint-record-snapshot-version-v1
 */

import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { BootstrapProbeSql } from "@/internal/generated/migration/bootstrap_probe.mapper.generated.js";
import { CheckpointRecordSnapshotVersionV1Sql } from "@/internal/generated/migration/checkpoint_record_snapshot_version_v1.mapper.generated.js";
import type { SchemaMigration } from "./schema-migration.js";

export const CheckpointRecordSnapshotVersionV1: SchemaMigration = {
    id: "checkpoint-record-snapshot-version-v1",
    async up(tx: TdbcConnection): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        const recordTables = await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeTable, { tableName: "checkpoint_record" });
        if (recordTables.length === 0) {
            return;
        }
        const columns = await tdbcTemplate.query<{ name: string }>(CheckpointRecordSnapshotVersionV1Sql.columns, {});
        if (!columns.some((column) => column.name === "snapshot_version")) {
            await tdbcTemplate.execute(CheckpointRecordSnapshotVersionV1Sql.addSnapshotVersion, {});
        }
    },
};
