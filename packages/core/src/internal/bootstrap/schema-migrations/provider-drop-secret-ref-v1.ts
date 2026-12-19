import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { ProviderMigrationSql } from "@/internal/generated/migration/provider_migration.mapper.generated.js";
import type { SchemaMigration } from "./schema-migration.js";

/** DDL 通道豁免 mapper 的先例（migration-ddl.ts）：CREATE/DROP/ALTER 语句不进 mapper xml。 */
const DROP_SECRET_REF_COLUMN_SQL = "ALTER TABLE llm_provider DROP COLUMN secret_ref";

/**
 * 密钥在 secret 表里的名字改为按服务商编号现算，llm_provider.secret_ref 不再承载信息，删掉这一列。
 */
export const ProviderDropSecretRefV1: SchemaMigration = {
    id: "provider-drop-secret-ref-v1",
    async up(tx: TdbcConnection): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        const columns = await tdbcTemplate.query<{ n: number }>(ProviderMigrationSql.countSecretRefColumn, {});
        if (Number(columns[0]?.n ?? 0) === 0) {
            return;
        }
        await tdbcTemplate.execute(DROP_SECRET_REF_COLUMN_SQL, {});
    },
};
