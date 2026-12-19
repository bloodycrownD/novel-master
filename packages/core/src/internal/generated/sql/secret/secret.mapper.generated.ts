/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/secret.mapper.xml 生成，勿手改。
 * namespace=secret；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/secret
 */

export const SecretSql = {
    queryByRefs: `SELECT ref, ciphertext, algo, updated_at_ms FROM secret
    <where>
      <if test="refs != null and refs.length != 0"> ref IN <foreach collection="refs" item="v" in="json"> </foreach></if>
    </where>
    ORDER BY ref
`,
    insert: `INSERT INTO secret (ref, ciphertext, algo, updated_at_ms)
    VALUES ( #{ref}, #{ciphertext}, #{algo}, #{updatedAtMs} )
    ON CONFLICT(ref) DO UPDATE SET
      ciphertext = excluded.ciphertext,
      algo = excluded.algo,
      updated_at_ms = excluded.updated_at_ms
`,
    deleteByRefs: `DELETE FROM secret
    <where>
      <if test="refs != null and refs.length != 0"> ref IN <foreach collection="refs" item="v" in="json"> </foreach></if>
    </where>
`,
    dumpBackupRows: `SELECT * FROM secret
`,
    backupRestoreColumns: `SELECT name FROM pragma_table_info('secret')
`,
    backupRestoreRows: `INSERT INTO secret (<foreach collection="columns" item="c" separator=", ">\${c}</foreach>) VALUES (<foreach collection="columns" item="c" separator=", ">?</foreach>)
`,
    scrubBackupRows: `DELETE FROM <if test="alias">\${alias}.</if>secret
`,
} as const;

/** <sql id> 片段原样导出（供 base repository 的结构化拼装等非语句消费）。 */
export const SecretSqlFragments = {
    selectColumns: `ref, ciphertext, algo, updated_at_ms
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const SecretSqlParams = {
    queryByRefs: [],
    insert: ["ref", "ciphertext", "algo", "updatedAtMs"],
    deleteByRefs: [],
    dumpBackupRows: [],
    backupRestoreColumns: [],
    backupRestoreRows: [],
    scrubBackupRows: [],
} as const;
