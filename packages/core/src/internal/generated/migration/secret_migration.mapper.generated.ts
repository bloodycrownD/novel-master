/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/secret_migration.mapper.xml 生成，勿手改。
 * namespace=secret_migration；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/migration
 */

export const SecretMigrationSql = {
    countLegacyTable: `SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'sksp_secrets'
`,
    queryLegacyRows: `SELECT ref, ciphertext, iv, algo FROM sksp_secrets ORDER BY ref
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const SecretMigrationSqlParams = {
    countLegacyTable: [],
    queryLegacyRows: [],
} as const;
