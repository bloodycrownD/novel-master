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
    countChatProjectAgentConfigResidue: `SELECT COUNT(*) AS cnt FROM chat_project
    WHERE agent_config_json IS NOT NULL
`,
    alignVfsEntryHeadVersion: `UPDATE vfs_entry SET head_version = version
`,
    probeVfsEntryColumns: `SELECT name FROM pragma_table_info('vfs_entry')
`,
    probeSavedModelColumns: `SELECT name FROM pragma_table_info('llm_saved_model')
`,
    probeVfsEntryPkColumns: `SELECT name, pk FROM pragma_table_info('vfs_entry')
`,
    probeChatSessionColumns: `SELECT name FROM pragma_table_info('chat_session')
`,
    probeChatProjectColumns: `SELECT name FROM pragma_table_info('chat_project')
`,
    probeUserVersion: `PRAGMA user_version
`,
    seedRootDir: `INSERT OR IGNORE INTO vfs_entry (path, parent_path, entry_kind, head_version, mtime_ms) VALUES ('/', '', 'directory', 0, #{mtimeMs})
`,
    seedMetaDir: `INSERT OR IGNORE INTO vfs_entry (path, parent_path, entry_kind, head_version, mtime_ms) VALUES ('/meta', '/', 'directory', 0, #{mtimeMs})
`,
    seedWorkplaceDir: `INSERT OR IGNORE INTO vfs_entry (path, parent_path, entry_kind, head_version, mtime_ms) VALUES ('/workplace', '/', 'directory', 0, #{mtimeMs})
`,
    seedProjectsDir: `INSERT OR IGNORE INTO vfs_entry (path, parent_path, entry_kind, head_version, mtime_ms) VALUES ('/projects', '/', 'directory', 0, #{mtimeMs})
`,
    probeTableColumns: `SELECT name FROM pragma_table_info('\${tableName}')
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const BootstrapProbeSqlParams = {
    probeTable: ["tableName"],
    probeWorktreeRuleTable: [],
    probeTableCreateSql: ["tableName"],
    countChatProjectAgentConfigResidue: [],
    alignVfsEntryHeadVersion: [],
    probeVfsEntryColumns: [],
    probeSavedModelColumns: [],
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
