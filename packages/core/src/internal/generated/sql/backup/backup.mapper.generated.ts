/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/backup.mapper.xml 生成，勿手改。
 * namespace=backup；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/backup
 */

export const BackupSql = {
    attachDatabase: `ATTACH DATABASE #{attachPath} AS \${alias}
`,
    detachDatabase: `DETACH DATABASE \${alias}
`,
    dumpBackupRows: `SELECT * FROM \${table}
`,
    backupRestoreColumns: `SELECT name FROM pragma_table_info(#{table})
`,
    backupRestoreRows: `INSERT INTO \${table} (<foreach collection="columns" item="c" separator=", ">\${c}</foreach>) VALUES (<foreach collection="columns" item="c" separator=", ">?</foreach>)
`,
    scrubBackupRows: `DELETE FROM <if test="alias">\${alias}.</if>\${table}
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const BackupSqlParams = {
    attachDatabase: ["attachPath"],
    detachDatabase: [],
    dumpBackupRows: [],
    backupRestoreColumns: ["table"],
    backupRestoreRows: [],
    scrubBackupRows: [],
} as const;
