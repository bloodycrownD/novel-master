/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/chat-message.mapper.xml 生成，勿手改。
 * namespace=chat_message；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/message
 */

export const ChatMessageSql = {
    queryByParams: `SELECT id, session_id, seq, role, content_json, created_at_ms, hidden, attachments_json, prompt_tokens, completion_tokens, total_tokens, cache_read_tokens, cache_creation_tokens, model_name, first_token_ms, duration_ms, extra_json, checkpoint_record_hash
    FROM chat_message
    <where>
      <if test="sessionId != null"> AND session_id = #{sessionId}</if>
      <if test="ids != null and ids.length != 0"> AND id IN (<foreach collection="ids" item="id" separator=", ">#{id}</foreach>)</if>
      <if test="role != null"> AND role = #{role}</if>
      <if test="hidden === false"> AND hidden = 0</if>
      <if test="hidden === true"> AND hidden = 1</if>
      <if test="fromSeq != null"> AND seq >= #{fromSeq}</if>
      <if test="toSeq != null"> AND seq <= #{toSeq}</if>
      <if test="beforeSeq != null"> AND seq < #{beforeSeq}</if>
    </where>
    ORDER BY seq <choose><when test="descending === true">DESC</when><otherwise>ASC</otherwise></choose>
    <if test="limit != null">LIMIT #{limit}</if>
    <if test="limit == null and offset != null">LIMIT -1</if>
    <if test="offset != null">OFFSET #{offset}</if>
`,
    queryById: `SELECT id, session_id, seq, role, content_json, created_at_ms, hidden, attachments_json, prompt_tokens, completion_tokens, total_tokens, cache_read_tokens, cache_creation_tokens, model_name, first_token_ms, duration_ms, extra_json, checkpoint_record_hash
    FROM chat_message
    WHERE id = #{id}
`,
    maxSeqBySession: `SELECT MAX(seq) AS max_seq FROM chat_message WHERE session_id = #{sessionId}
`,
    insert: `INSERT INTO chat_message (id, session_id, seq, role, content_json, created_at_ms, hidden, attachments_json, prompt_tokens, completion_tokens, total_tokens, cache_read_tokens, cache_creation_tokens, model_name, first_token_ms, duration_ms, extra_json, checkpoint_record_hash)
    VALUES (#{id}, #{sessionId}, #{seq}, #{role}, #{contentJson}, #{createdAtMs}, #{hidden}, #{attachmentsJson}, #{promptTokens}, #{completionTokens}, #{totalTokens}, #{cacheReadTokens}, #{cacheCreationTokens}, #{modelName}, #{firstTokenMs}, #{durationMs}, #{extraJson}, #{checkpointRecordHash})
`,
    insertBatch: `INSERT INTO chat_message (id, session_id, seq, role, content_json, created_at_ms, hidden, attachments_json, prompt_tokens, completion_tokens, total_tokens, cache_read_tokens, cache_creation_tokens, model_name, first_token_ms, duration_ms, extra_json, checkpoint_record_hash)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`,
    insertCopyMap: `INSERT INTO temp.tmp_message_copy_map (old_id, new_id, seq)
    SELECT id,
           lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' ||
           substr(lower(hex(randomblob(2))), 2) || '-' ||
           substr('89ab', 1 + abs(random() % 4), 1) ||
           substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
           seq
      FROM chat_message
     WHERE session_id = #{fromSessionId}
    <if test="toSeq != null"> AND seq <= #{toSeq}</if>
`,
    copyBySession: `INSERT INTO chat_message (id, session_id, seq, role, content_json, created_at_ms, hidden, attachments_json, prompt_tokens, completion_tokens, total_tokens, cache_read_tokens, cache_creation_tokens, model_name, first_token_ms, duration_ms, extra_json, checkpoint_record_hash)
    SELECT map.new_id, #{toSessionId}, m.seq, m.role, m.content_json, m.created_at_ms, m.hidden, m.attachments_json, m.prompt_tokens, m.completion_tokens, m.total_tokens, m.cache_read_tokens, m.cache_creation_tokens, m.model_name, m.first_token_ms, m.duration_ms, m.extra_json, m.checkpoint_record_hash
      FROM chat_message m
      JOIN temp.tmp_message_copy_map map ON map.old_id = m.id
     WHERE m.session_id = #{fromSessionId}
`,
    updateByParams: `UPDATE chat_message
    <trim prefix="SET " suffixOverrides=",">
      <if test="contentJson !== undefined">content_json = #{contentJson},</if>
      <if test="hidden !== undefined">hidden = #{hidden},</if>
      <if test="attachmentsJson !== undefined">attachments_json = #{attachmentsJson},</if>
      <if test="modelName !== undefined">model_name = #{modelName},</if>
      <if test="usageProvided === true">prompt_tokens = #{promptTokens}, completion_tokens = #{completionTokens}, total_tokens = #{totalTokens}, cache_read_tokens = #{cacheReadTokens}, cache_creation_tokens = #{cacheCreationTokens}, first_token_ms = #{firstTokenMs}, duration_ms = #{durationMs},</if>
      <if test="extraJson !== undefined">extra_json = #{extraJson},</if>
      <if test="checkpointRecordHash !== undefined">checkpoint_record_hash = #{checkpointRecordHash},</if>
    </trim>
    WHERE id = #{id}
`,
    updateHiddenBySeqRange: `UPDATE chat_message
    SET hidden = #{hidden}
    WHERE session_id = #{sessionId} AND seq >= #{fromSeq} AND seq <= #{toSeq} AND hidden = #{prevHidden}
`,
    queryCheckpointMessageIdAtOrBefore: `SELECT id AS message_id
    FROM chat_message
    WHERE session_id = #{sessionId} AND seq <= #{maxSeq} AND checkpoint_record_hash IS NOT NULL
    ORDER BY seq DESC
    LIMIT 1
`,
    clearCheckpointRecordHashesBySession: `UPDATE chat_message
    SET checkpoint_record_hash = NULL
    WHERE session_id = #{sessionId} AND checkpoint_record_hash IS NOT NULL
`,
    deleteByParams: `DELETE
    FROM chat_message
    <where>
      <if test="id != null"> AND id = #{id}</if>
      <if test="sessionId != null"> AND session_id = #{sessionId}</if>
      <if test="afterSeq != null"> AND seq > #{afterSeq}</if>
    </where>
`,
    listLegacyColumns: `SELECT name FROM pragma_table_info('chat_message') WHERE name IN ('content_encoding', 'content_blob', 'raw_json', 'provider_id', 'provider')
`,
    countLegacyContentBlobRows: `SELECT COUNT(*) AS n FROM chat_message WHERE content_blob IS NOT NULL
`,
    listContentBlocksRowsPage: `SELECT id, session_id, seq, role, provider, content_json
    FROM chat_message
    <where>
      <if test="afterSessionId != null">
        session_id > #{afterSessionId}
        OR (session_id = #{afterSessionId} AND (seq > #{afterSeq} OR (seq = #{afterSeq} AND id > #{afterId})))
      </if>
    </where>
    ORDER BY session_id, seq, id
    LIMIT #{limit}
`,
    listContentBlocksRowsPageWithoutProvider: `SELECT id, session_id, seq, role, content_json
    FROM chat_message
    <where>
      <if test="afterSessionId != null">
        session_id > #{afterSessionId}
        OR (session_id = #{afterSessionId} AND (seq > #{afterSeq} OR (seq = #{afterSeq} AND id > #{afterId})))
      </if>
    </where>
    ORDER BY session_id, seq, id
    LIMIT #{limit}
`,
    listAttachmentRows: `SELECT id, attachments_json
    FROM chat_message
    WHERE attachments_json IS NOT NULL AND attachments_json != ''
    ORDER BY session_id, seq, id
`,
    copyCheckpointRecordHashesFromLegacyAnchor: `UPDATE chat_message
       SET checkpoint_record_hash = (
         SELECT mc.record_hash FROM message_checkpoint mc
          WHERE mc.message_id = chat_message.id AND mc.session_id = chat_message.session_id
       )
     WHERE EXISTS (
       SELECT 1 FROM message_checkpoint mc
        WHERE mc.message_id = chat_message.id AND mc.session_id = chat_message.session_id
     )
`,
} as const;

/** <sql id> 片段原样导出（供 base repository 的结构化拼装等非语句消费）。 */
export const ChatMessageSqlFragments = {
    selectColumns: `id, session_id, seq, role, content_json, created_at_ms, hidden, attachments_json, prompt_tokens, completion_tokens, total_tokens, cache_read_tokens, cache_creation_tokens, model_name, first_token_ms, duration_ms, extra_json, checkpoint_record_hash
`,
    insertColumns: `id, session_id, seq, role, content_json, created_at_ms, hidden, attachments_json, prompt_tokens, completion_tokens, total_tokens, cache_read_tokens, cache_creation_tokens, model_name, first_token_ms, duration_ms, extra_json, checkpoint_record_hash
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const ChatMessageSqlParams = {
    queryByParams: ["sessionId", "id", "role", "fromSeq", "toSeq", "beforeSeq", "limit", "offset"],
    queryById: ["id"],
    maxSeqBySession: ["sessionId"],
    insert: ["id", "sessionId", "seq", "role", "contentJson", "createdAtMs", "hidden", "attachmentsJson", "promptTokens", "completionTokens", "totalTokens", "cacheReadTokens", "cacheCreationTokens", "modelName", "firstTokenMs", "durationMs", "extraJson", "checkpointRecordHash"],
    insertBatch: [],
    insertCopyMap: ["fromSessionId", "toSeq"],
    copyBySession: ["toSessionId", "fromSessionId"],
    updateByParams: ["contentJson", "hidden", "attachmentsJson", "modelName", "promptTokens", "completionTokens", "totalTokens", "cacheReadTokens", "cacheCreationTokens", "firstTokenMs", "durationMs", "extraJson", "checkpointRecordHash", "id"],
    updateHiddenBySeqRange: ["hidden", "sessionId", "fromSeq", "toSeq", "prevHidden"],
    queryCheckpointMessageIdAtOrBefore: ["sessionId", "maxSeq"],
    clearCheckpointRecordHashesBySession: ["sessionId"],
    deleteByParams: ["id", "sessionId", "afterSeq"],
    listLegacyColumns: [],
    countLegacyContentBlobRows: [],
    listContentBlocksRowsPage: ["afterSessionId", "afterSeq", "afterId", "limit"],
    listContentBlocksRowsPageWithoutProvider: ["afterSessionId", "afterSeq", "afterId", "limit"],
    listAttachmentRows: [],
    copyCheckpointRecordHashesFromLegacyAnchor: [],
} as const;
