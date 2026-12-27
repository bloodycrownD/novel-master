/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/vfs-unified-path-v1.mapper.xml 生成，勿手改。
 * namespace=vfs_unified_path_migration；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/migration
 */

export const VfsUnifiedPathMigrationSql = {
    countScopeKeyColumns: `SELECT COUNT(*) AS n FROM pragma_table_info('vfs_entry') WHERE name = 'scope_key'
`,
    countEntryContentResidue: `SELECT COUNT(*) AS n FROM vfs_entry WHERE content IS NOT NULL
`,
    countEntryRowsByKind: `SELECT entry_kind AS kind, COUNT(*) AS n FROM vfs_entry GROUP BY entry_kind
`,
    countRevisionRows: `SELECT COUNT(*) AS n FROM vfs_revision
`,
    listSessionProjects: `SELECT id AS id, project_id AS projectId FROM chat_session
`,
    listProjectIds: `SELECT id AS id FROM chat_project
`,
    listLiveRevisionsForMap: `SELECT r.entry_id AS entryId, r.version AS version, r.mtime_ms AS mtimeMs,
           e.scope_key AS scopeKey, e.path AS domainPath
       FROM vfs_revision r JOIN vfs_entry e ON e.entry_id = r.entry_id
       ORDER BY r.mtime_ms, r.entry_id, r.version
`,
    listOrphanRevisions: `SELECT r.entry_id AS entryId, r.version AS version, r.mtime_ms AS mtimeMs
       FROM vfs_revision r WHERE NOT EXISTS (SELECT 1 FROM vfs_entry e WHERE e.entry_id = r.entry_id)
       ORDER BY r.mtime_ms, r.entry_id, r.version
`,
    listOrphanPointersOrdered: `SELECT entry_id AS entryId, revision_version AS version, path AS snapshot, session_id AS sessionId
       FROM message_checkpoint_file ORDER BY session_id, message_id
`,
    insertRevMapRows: `INSERT INTO vfs_unified_rev_map (entry_id, old_version, new_version, path) VALUES <foreach collection="rows" item="row" separator=",">(?, ?, ?, ?)</foreach>
`,
    copyRevisionsFromMap: `INSERT INTO vfs_revision_new (version, path, status, mtime_ms, content_hash, source)
       SELECT m.new_version, m.path, r.status, r.mtime_ms, r.content_hash, 'user'
       FROM vfs_unified_rev_map m JOIN vfs_revision r ON r.entry_id = m.entry_id AND r.version = m.old_version
       ORDER BY m.new_version
`,
    listLegacyEntries: `SELECT entry_id AS entryId, scope_key AS scopeKey, path AS domainPath, entry_kind AS entryKind,
           content_hash AS contentHash, head_version AS headVersion, mtime_ms AS mtimeMs
       FROM vfs_entry
`,
    insertLegacyEntryRows: `INSERT INTO vfs_entry_new (path, parent_path, entry_kind, content_hash, head_version, mtime_ms) VALUES <foreach collection="rows" item="row" separator=",">(?, ?, ?, ?, ?, ?)</foreach>
`,
    insertDirectoryRows: `INSERT OR IGNORE INTO vfs_entry_new (path, parent_path, entry_kind, content_hash, head_version, mtime_ms) VALUES <foreach collection="rows" item="row" separator=",">(?, ?, 'directory', NULL, 0, ?)</foreach>
`,
    listLegacyPointers: `SELECT session_id AS sessionId, message_id AS messageId, entry_id AS entryId,
           revision_version AS version, path AS snapshot
       FROM message_checkpoint_file
`,
    listLegacyAnchors: `SELECT session_id AS sessionId, message_id AS messageId, created_at_ms AS createdAtMs FROM message_checkpoint
`,
    insertCheckpointRecord: `INSERT OR IGNORE INTO checkpoint_record (record_hash, payload) VALUES (#{recordHash}, #{payload})
`,
    updateChatMessageCheckpointHash: `UPDATE chat_message SET checkpoint_record_hash = #{recordHash} WHERE id = #{messageId} AND session_id = #{sessionId}
`,
    countDirRuleRows: `SELECT COUNT(*) AS n FROM workplace_dir_rule
`,
    countFileRuleRows: `SELECT COUNT(*) AS n FROM workplace_file_rule
`,
    listDirRuleRows: `SELECT scope_key AS scopeKey, logical_path AS logicalPath, rule_enabled AS ruleEnabled,
           sort_field AS sortField, sort_order AS sortOrder, head_count AS headCount,
           tail_count AS tailCount, fill_policy AS fillPolicy
       FROM workplace_dir_rule
`,
    listFileRuleRows: `SELECT scope_key AS scopeKey, logical_path AS logicalPath, inclusion_mode AS inclusionMode FROM workplace_file_rule
`,
    insertDirRuleRows: `INSERT OR IGNORE INTO workplace_dir_rule_new (dir_path, rule_enabled, sort_field, sort_order, head_count, tail_count, fill_policy) VALUES <foreach collection="rows" item="row" separator=",">(?, ?, ?, ?, ?, ?, ?)</foreach>
`,
    insertFileRuleRows: `INSERT OR IGNORE INTO workplace_file_rule_new (path, inclusion_mode) VALUES <foreach collection="rows" item="row" separator=",">(?, ?)</foreach>
`,
    listSkillDirectories: `SELECT path AS path FROM vfs_entry
       WHERE entry_kind = 'directory'
         AND ((path >= '/meta/skills/' AND path < #{skillsRangeEnd}) OR path LIKE '/projects/%/meta/skills/%')
`,
    findSkillMdHash: `SELECT content_hash AS contentHash FROM vfs_entry WHERE path = #{skillMdPath}
`,
    renameRevisionSubtreePrefix: `UPDATE vfs_revision
       SET path = #{newPrefix} || substr(path, length(#{oldPrefix}) + 1)
       WHERE path >= #{oldPrefix} AND path < #{rangeEnd}
`,
    updateSkillDisabledName: `UPDATE skill_disabled_rule SET skill_name = #{newName} WHERE skill_name = #{oldName}
`,
    nextRevisionVersion: `SELECT COALESCE(MAX(version), 0) + 1 AS nextVersion FROM vfs_revision
`,
    insertLegacyRevision: `INSERT INTO vfs_revision (version, path, content_hash, status, mtime_ms, source)
    VALUES (#{version}, #{path}, #{contentHash}, 'active', #{mtimeMs}, 'user')
`,
    updateLegacyEntryHead: `UPDATE vfs_entry SET head_version = #{version} WHERE path = #{path}
`,
    insertLegacyEntryRow: `INSERT INTO vfs_entry (path, parent_path, entry_kind, content_hash, head_version, mtime_ms, rule_json)
    VALUES (#{path},
            CASE WHEN #{path} = '/' THEN ''
                 WHEN instr(substr(#{path}, 2), '/') = 0 THEN '/'
                 ELSE rtrim(rtrim(#{path}, replace(#{path}, '/', '')), '/') END,
            #{entryKind}, #{contentHash}, 0, #{mtimeMs}, NULL)
`,
    updateLegacyEntryContent: `UPDATE vfs_entry SET content_hash = #{contentHash}, mtime_ms = #{mtimeMs} WHERE path = #{path}
`,
    listAgentRows: `SELECT agent_id AS agentId, prompts_json AS promptsJson FROM agent_definition
`,
    listPackBlobHashes: `SELECT content_hash AS h FROM vfs_content_blob
`,
    listReferencedContentHashes: `SELECT DISTINCT content_hash AS h FROM (
      SELECT content_hash AS content_hash FROM vfs_entry WHERE content_hash IS NOT NULL
      UNION
      SELECT content_hash AS content_hash FROM vfs_revision WHERE content_hash IS NOT NULL
    )
`,
    listPackMembers: `SELECT m.content_hash AS contentHash, p.pack_id AS packId, p.format AS format,
           p.bytes AS bytes, m.offset AS offset, m.length AS length
       FROM vfs_content_pack_member m JOIN vfs_content_pack p ON p.pack_id = m.pack_id
`,
    findPackMemberByHash: `SELECT p.format AS format, p.bytes AS bytes, m.offset AS offset, m.length AS length
       FROM vfs_content_pack_member m JOIN vfs_content_pack p ON p.pack_id = m.pack_id
       WHERE m.content_hash = #{contentHash}
`,
    recountBlobRefs: `UPDATE vfs_content_blob
       SET ref_count = (SELECT COUNT(*) FROM vfs_revision WHERE vfs_revision.content_hash = vfs_content_blob.content_hash)
`,
    deleteUnreferencedBlobs: `DELETE FROM vfs_content_blob
       WHERE ref_count = 0
         AND content_hash NOT IN (SELECT content_hash FROM vfs_entry WHERE content_hash IS NOT NULL)
`,
    clearFileCacheRows: `DELETE FROM session_file_cache_entry
`,
    countFileRows: `SELECT COUNT(*) AS n FROM vfs_entry WHERE entry_kind = 'file'
`,
    countDirectoryRows: `SELECT COUNT(*) AS n FROM vfs_entry WHERE entry_kind = 'directory'
`,
    countActiveMissingBlob: `SELECT COUNT(*) AS n FROM vfs_revision
       WHERE status = 'active'
         AND (content_hash IS NULL OR content_hash NOT IN (SELECT content_hash FROM vfs_content_blob))
`,
    countBrokenHeads: `SELECT COUNT(*) AS n FROM vfs_entry e
       WHERE e.entry_kind = 'file' AND e.head_version != 0
         AND (NOT EXISTS (SELECT 1 FROM vfs_revision r WHERE r.version = e.head_version)
              OR (SELECT r.path FROM vfs_revision r WHERE r.version = e.head_version) != e.path)
`,
    countZeroHeadFiles: `SELECT COUNT(*) AS n FROM vfs_entry WHERE entry_kind = 'file' AND head_version = 0
`,
    findAnchorRecordPayload: `SELECT cr.payload AS payload
       FROM chat_message cm JOIN checkpoint_record cr ON cr.record_hash = cm.checkpoint_record_hash
       WHERE cm.session_id = #{sessionId} AND cm.id = #{messageId}
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const VfsUnifiedPathMigrationSqlParams = {
    countScopeKeyColumns: [],
    countEntryContentResidue: [],
    countEntryRowsByKind: [],
    countRevisionRows: [],
    listSessionProjects: [],
    listProjectIds: [],
    listLiveRevisionsForMap: [],
    listOrphanRevisions: [],
    listOrphanPointersOrdered: [],
    insertRevMapRows: [],
    copyRevisionsFromMap: [],
    listLegacyEntries: [],
    insertLegacyEntryRows: [],
    insertDirectoryRows: [],
    listLegacyPointers: [],
    listLegacyAnchors: [],
    insertCheckpointRecord: ["recordHash", "payload"],
    updateChatMessageCheckpointHash: ["recordHash", "messageId", "sessionId"],
    countDirRuleRows: [],
    countFileRuleRows: [],
    listDirRuleRows: [],
    listFileRuleRows: [],
    insertDirRuleRows: [],
    insertFileRuleRows: [],
    listSkillDirectories: ["skillsRangeEnd"],
    findSkillMdHash: ["skillMdPath"],
    renameRevisionSubtreePrefix: ["newPrefix", "oldPrefix", "rangeEnd"],
    updateSkillDisabledName: ["newName", "oldName"],
    nextRevisionVersion: [],
    insertLegacyRevision: ["version", "path", "contentHash", "mtimeMs"],
    updateLegacyEntryHead: ["version", "path"],
    insertLegacyEntryRow: ["path", "entryKind", "contentHash", "mtimeMs"],
    updateLegacyEntryContent: ["contentHash", "mtimeMs", "path"],
    listAgentRows: [],
    listPackBlobHashes: [],
    listReferencedContentHashes: [],
    listPackMembers: [],
    findPackMemberByHash: ["contentHash"],
    recountBlobRefs: [],
    deleteUnreferencedBlobs: [],
    clearFileCacheRows: [],
    countFileRows: [],
    countDirectoryRows: [],
    countActiveMissingBlob: [],
    countBrokenHeads: [],
    countZeroHeadFiles: [],
    findAnchorRecordPayload: ["sessionId", "messageId"],
} as const;
