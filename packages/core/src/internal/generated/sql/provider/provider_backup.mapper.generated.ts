/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/provider-backup.mapper.xml 生成，勿手改。
 * namespace=provider_backup；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/provider
 */

export const ProviderBackupSql = {
    dumpTable: `SELECT * FROM \${table}
`,
    tableColumns: `SELECT name FROM pragma_table_info('\${table}')
`,
    restoreRows: `INSERT INTO \${table} (<foreach collection="columns" item="c" separator=", ">\${c}</foreach>) VALUES (<foreach collection="columns" item="c" separator=", ">?</foreach>)
`,
    scrubTable: `DELETE FROM <if test="alias">\${alias}.</if>\${table}
`,
    attachDatabase: `ATTACH DATABASE #{attachPath} AS \${alias}
`,
    detachDatabase: `DETACH DATABASE \${alias}
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const ProviderBackupSqlParams = {
    dumpTable: [],
    tableColumns: [],
    restoreRows: [],
    scrubTable: [],
    attachDatabase: ["attachPath"],
    detachDatabase: [],
} as const;
