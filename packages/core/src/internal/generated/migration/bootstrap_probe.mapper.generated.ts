/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/bootstrap-probe.mapper.xml 生成，勿手改。
 * namespace=bootstrap_probe；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/migration
 */

export const BootstrapProbeSql = {
    probeTable: `SELECT name FROM sqlite_master
    WHERE type = 'table' AND name = #{tableName}
`,
    probeWorktreeRuleTable: `SELECT name FROM sqlite_master
    WHERE type = 'table' AND (name = 'worktree_dir_rule' OR name = 'worktree_file_rule')
`,
    probeTableCreateSql: `SELECT sql FROM sqlite_master
    WHERE type = 'table' AND name = #{tableName}
`,
    probeTableColumnInfo: `SELECT name, type, "notnull" AS "notnull", pk FROM pragma_table_info('\${tableName}')
`,
    alignVfsEntryHeadVersion: `UPDATE vfs_entry SET head_version = CASE
      WHEN version IS NULL OR CAST(version AS TEXT) = '0' THEN NULL
      ELSE version
    END
    WHERE head_version IS NULL AND version IS NOT NULL AND CAST(version AS TEXT) != '0'
`,
    alignVfsEntryRuleJsonFromDirRule: `UPDATE vfs_entry SET rule_json = (
      SELECT json_object(
        'enabled', json(CASE WHEN d.rule_enabled = 1 THEN 'true' ELSE 'false' END),
        'sort', json_object('field', d.sort_field, 'order', d.sort_order),
        'take', json_object('head', d.head_count, 'tail', d.tail_count),
        'fill', d.fill_policy)
      FROM workplace_dir_rule d WHERE d.dir_path = vfs_entry.path)
    WHERE vfs_entry.rule_json IS NULL AND vfs_entry.entry_kind = 'directory'
      AND EXISTS (SELECT 1 FROM workplace_dir_rule d WHERE d.dir_path = vfs_entry.path)
`,
    alignVfsEntryRuleJsonFromFileRule: `UPDATE vfs_entry SET rule_json = (
      SELECT json_object('inclusion', f.inclusion_mode)
      FROM workplace_file_rule f WHERE f.path = vfs_entry.path)
    WHERE vfs_entry.rule_json IS NULL AND vfs_entry.entry_kind = 'file'
      AND EXISTS (SELECT 1 FROM workplace_file_rule f WHERE f.path = vfs_entry.path)
`,
    countDirRuleRows: `SELECT COUNT(*) AS cnt FROM workplace_dir_rule
`,
    countFileRuleRows: `SELECT COUNT(*) AS cnt FROM workplace_file_rule
`,
    countVfsEntryRuleJsonRows: `SELECT COUNT(*) AS cnt FROM vfs_entry WHERE rule_json IS NOT NULL
`,
    probeVfsEntryColumns: `SELECT name FROM pragma_table_info('vfs_entry')
`,
    probeModelColumns: `SELECT name FROM pragma_table_info('llm_saved_model')
`,
    probeVfsEntryPkColumns: `SELECT name, pk FROM pragma_table_info('vfs_entry')
`,
    probeChatSessionColumns: `SELECT name FROM pragma_table_info('chat_session')
`,
    probeChatProjectColumns: `SELECT name FROM pragma_table_info('chat_project')
`,
    probeUserVersion: `PRAGMA user_version
`,
    seedRootDir: `INSERT OR IGNORE INTO vfs_entry (path, parent_path, entry_kind, head_version, mtime_ms) VALUES ('/', '', 'directory', NULL, #{mtimeMs})
`,
    seedMetaDir: `INSERT OR IGNORE INTO vfs_entry (path, parent_path, entry_kind, head_version, mtime_ms) VALUES ('/meta', '/', 'directory', NULL, #{mtimeMs})
`,
    seedWorkplaceDir: `INSERT OR IGNORE INTO vfs_entry (path, parent_path, entry_kind, head_version, mtime_ms) VALUES ('/workplace', '/', 'directory', NULL, #{mtimeMs})
`,
    seedProjectsDir: `INSERT OR IGNORE INTO vfs_entry (path, parent_path, entry_kind, head_version, mtime_ms) VALUES ('/projects', '/', 'directory', NULL, #{mtimeMs})
`,
    probeTableColumns: `SELECT name FROM pragma_table_info('\${tableName}')
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const BootstrapProbeSqlParams = {
    probeTable: ["tableName"],
    probeWorktreeRuleTable: [],
    probeTableCreateSql: ["tableName"],
    probeTableColumnInfo: [],
    alignVfsEntryHeadVersion: [],
    alignVfsEntryRuleJsonFromDirRule: [],
    alignVfsEntryRuleJsonFromFileRule: [],
    countDirRuleRows: [],
    countFileRuleRows: [],
    countVfsEntryRuleJsonRows: [],
    probeVfsEntryColumns: [],
    probeModelColumns: [],
    probeVfsEntryPkColumns: [],
    probeChatSessionColumns: [],
    probeChatProjectColumns: [],
    probeUserVersion: [],
    seedRootDir: ["mtimeMs"],
    seedMetaDir: ["mtimeMs"],
    seedWorkplaceDir: ["mtimeMs"],
    seedProjectsDir: ["mtimeMs"],
    probeTableColumns: [],
} as const;
