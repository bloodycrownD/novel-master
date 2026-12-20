/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/schema/*.sql 生成，勿手改。
 * 每个域一个 .sql 文件（幂等 DDL，分号分隔），装配方逐条 tx.execute；
 * 空数组域（session-fs）不产文件、导出随消费点退役。
 *
 * @module internal/generated/schema
 */

/** chat.sql 的幂等 DDL 语句序列（执行顺序 = 文件内顺序）。 */
export const CHAT_SCHEMA_STATEMENTS: readonly string[] = [
    `CREATE TABLE IF NOT EXISTS chat_project (
    id TEXT NOT NULL PRIMARY KEY,
    name TEXT NOT NULL,
    agent_config_json TEXT NULL,
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL,
    deleted_at_ms INTEGER NULL
  )
`,
    `CREATE TABLE IF NOT EXISTS chat_session (
    id TEXT NOT NULL PRIMARY KEY,
    project_id TEXT NOT NULL,
    title TEXT,
    composer_draft_json TEXT NULL,
    agent_config_json TEXT NULL,
    parent_session_id TEXT NULL,
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL,
    deleted_at_ms INTEGER NULL,
    copy_status TEXT NULL,
    copy_source_session_id TEXT NULL,
    copy_source_seq INTEGER NULL
  )
`,
    `CREATE INDEX IF NOT EXISTS idx_chat_session_project
    ON chat_session(project_id)
`,
    `CREATE TABLE IF NOT EXISTS chat_message (
    id TEXT NOT NULL PRIMARY KEY,
    session_id TEXT NOT NULL,
    seq INTEGER NOT NULL CHECK (seq >= 1),
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system', 'tool')),
    content_json TEXT NOT NULL,
    provider TEXT,
    provider_id TEXT NULL,
    raw_json TEXT,
    created_at_ms INTEGER NOT NULL,
    hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),
    attachments_json TEXT NULL,
    prompt_tokens INTEGER,
    completion_tokens INTEGER,
    total_tokens INTEGER,
    cache_read_tokens INTEGER NULL,
    cache_creation_tokens INTEGER NULL,
    model_name TEXT NULL,
    first_token_ms INTEGER NULL,
    duration_ms INTEGER NULL,
    -- 消息正文存储（明文为正形态）：写侧直写 content_json，两列恒 NULL。
    -- 两列仅作为历史列保留（存量压缩行的痕迹），读路径只认 content_json。
    -- CHECK 对 NULL 放行（写法对齐 vfs_content_blob.encoding 先例）——
    -- legacy 明文行两列皆 NULL，永远合法，这是迁移可中断、e2e fixture 直插
    -- 明文仍可用的地基。
    content_encoding TEXT NULL CHECK (content_encoding IN ('zlib', 'zlib-b64')),
    content_blob BLOB NULL,
    UNIQUE (session_id, seq)
  )
`,
    `CREATE INDEX IF NOT EXISTS idx_chat_message_created_at
    ON chat_message(created_at_ms)
`,
] as const;

/** file-cache.sql 的幂等 DDL 语句序列（执行顺序 = 文件内顺序）。 */
export const FILE_CACHE_SCHEMA_STATEMENTS: readonly string[] = [
    `CREATE TABLE IF NOT EXISTS session_file_cache_blob (
    content_hash TEXT NOT NULL PRIMARY KEY,
    encoding TEXT NOT NULL CHECK (encoding IN ('zlib', 'zlib-b64')),
    bytes BLOB NOT NULL,
    byte_len INTEGER NOT NULL
  ) WITHOUT ROWID
`,
    `CREATE TABLE IF NOT EXISTS session_file_cache_entry (
    session_id TEXT NOT NULL,
    key TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    mtime_ms INTEGER NOT NULL,
    PRIMARY KEY (session_id, key)
  )
`,
    `CREATE INDEX IF NOT EXISTS idx_session_file_cache_hash
    ON session_file_cache_entry(content_hash)
`,
] as const;

/** kkv.sql 的幂等 DDL 语句序列（执行顺序 = 文件内顺序）。 */
export const KKV_SCHEMA_STATEMENTS: readonly string[] = [
    `CREATE TABLE IF NOT EXISTS kkv_entry (
    module TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (module, key)
  )
`,
] as const;

/** mcp.sql 的幂等 DDL 语句序列（执行顺序 = 文件内顺序）。 */
export const MCP_SCHEMA_STATEMENTS: readonly string[] = [
    `CREATE TABLE IF NOT EXISTS mcp_server (
    id TEXT NOT NULL PRIMARY KEY,
    description TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    transport_type TEXT NOT NULL,
    url TEXT NOT NULL,
    auth_type TEXT NOT NULL,
    secret_ref TEXT,
    config_json TEXT NOT NULL,
    tools_json TEXT NOT NULL DEFAULT '{}',
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL
)
`,
] as const;

/** message-checkpoint.sql 的幂等 DDL 语句序列（执行顺序 = 文件内顺序）。 */
export const MESSAGE_CHECKPOINT_SCHEMA_STATEMENTS: readonly string[] = [
    `CREATE TABLE IF NOT EXISTS message_checkpoint (
  session_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  record_hash TEXT NOT NULL,
  PRIMARY KEY (session_id, message_id)
) WITHOUT ROWID
`,
    `CREATE TABLE IF NOT EXISTS checkpoint_record (
  record_hash TEXT PRIMARY KEY,   -- 只对 payload 计算，不含任何会话标识
  payload TEXT NOT NULL           -- 紧凑串：\x1E 分隔条目，每条目 version\x1F相对路径，按路径排序
)
`,
] as const;

/** provider.sql 的幂等 DDL 语句序列（执行顺序 = 文件内顺序）。 */
export const PROVIDER_SCHEMA_STATEMENTS: readonly string[] = [
    `CREATE TABLE IF NOT EXISTS llm_provider (
  id TEXT NOT NULL PRIMARY KEY,
  builtin_key TEXT UNIQUE,
  protocol TEXT NOT NULL CHECK (protocol IN ('openai', 'anthropic', 'gemini')),
  base_url TEXT NOT NULL,
  display_name TEXT NOT NULL,
  headers_json TEXT NOT NULL DEFAULT '{}',
  body_params_json TEXT NOT NULL DEFAULT '{}',
  is_builtin INTEGER NOT NULL DEFAULT 0 CHECK (is_builtin IN (0, 1)),
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL
)
`,
    `CREATE TABLE IF NOT EXISTS llm_saved_model (
  id TEXT NOT NULL PRIMARY KEY,
  provider_id TEXT NOT NULL,
  vendor_model_id TEXT NOT NULL,
  model_name TEXT NOT NULL,
  settings_json TEXT NOT NULL CHECK (settings_json IS NULL OR json_valid(settings_json)),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL,
  FOREIGN KEY (provider_id) REFERENCES llm_provider(id) ON DELETE CASCADE
)
`,
    `CREATE INDEX IF NOT EXISTS idx_llm_saved_model_provider
    ON llm_saved_model(provider_id)
`,
] as const;

/** secret.sql 的幂等 DDL 语句序列（执行顺序 = 文件内顺序）。 */
export const SECRET_SCHEMA_STATEMENTS: readonly string[] = [
    `CREATE TABLE IF NOT EXISTS secret (
  ref TEXT NOT NULL PRIMARY KEY,
  ciphertext TEXT NOT NULL,
  algo TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL
)
`,
] as const;

/** session-kkv.sql 的幂等 DDL 语句序列（执行顺序 = 文件内顺序）。 */
export const SESSION_KKV_SCHEMA_STATEMENTS: readonly string[] = [
    `CREATE TABLE IF NOT EXISTS session_kkv_entry (
    session_id TEXT NOT NULL,
    domain TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (session_id, domain, key)
  )
`,
    `CREATE INDEX IF NOT EXISTS idx_session_kkv_session ON session_kkv_entry(session_id)
`,
] as const;

/** session-run-state.sql 的幂等 DDL 语句序列（执行顺序 = 文件内顺序）。 */
export const SESSION_RUN_STATE_SCHEMA_STATEMENTS: readonly string[] = [
    `CREATE TABLE IF NOT EXISTS session_run_state (
    session_id TEXT NOT NULL PRIMARY KEY,
    project_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('starting', 'running', 'settled')),
    started_at_ms INTEGER NOT NULL,
    text_chars INTEGER NOT NULL DEFAULT 0,
    thinking_chars INTEGER NOT NULL DEFAULT 0,
    completion_tokens INTEGER NOT NULL DEFAULT 0,
    token_source TEXT NOT NULL DEFAULT 'heuristic',
    partial_text TEXT NULL,
    partial_thinking TEXT NULL,
    pending_children_json TEXT NULL,
    updated_at_ms INTEGER NOT NULL
  )
`,
    `CREATE INDEX IF NOT EXISTS idx_session_run_state_project
    ON session_run_state(project_id)
`,
] as const;

/** skills.sql 的幂等 DDL 语句序列（执行顺序 = 文件内顺序）。 */
export const SKILLS_SCHEMA_STATEMENTS: readonly string[] = [
    `CREATE TABLE IF NOT EXISTS skill_register (
    scope_key TEXT NOT NULL,
    skill_name TEXT NOT NULL,
    enabled INTEGER NOT NULL,
    PRIMARY KEY (scope_key, skill_name)
  )
`,
] as const;

/** smart-sort-rule.sql 的幂等 DDL 语句序列（执行顺序 = 文件内顺序）。 */
export const SMART_SORT_RULE_SCHEMA_STATEMENTS: readonly string[] = [
    `CREATE TABLE IF NOT EXISTS smart_sort_rule (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    pattern TEXT NOT NULL,
    flags TEXT NOT NULL DEFAULT '' CHECK (flags NOT GLOB '*[^gimsuy]*'),
    capture_kind TEXT NOT NULL DEFAULT 'smart' CHECK (capture_kind IN ('smart', 'fixed_min', 'fixed_max')),
    description TEXT,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    sort_order INTEGER NOT NULL,
    builtin INTEGER NOT NULL DEFAULT 0 CHECK (builtin IN (0, 1)),
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL
  )
`,
    `CREATE INDEX IF NOT EXISTS idx_smart_sort_rule_order ON smart_sort_rule(sort_order)
`,
] as const;

/** usage-record.sql 的幂等 DDL 语句序列（执行顺序 = 文件内顺序）。 */
export const USAGE_RECORD_SCHEMA_STATEMENTS: readonly string[] = [
    `CREATE TABLE IF NOT EXISTS usage_record (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    -- 溯源：产生本请求的会话（可空；不设外键，会话删除后本行保留）
    session_id TEXT NULL,
    -- 溯源：本请求对应的 assistant 消息在会话内的 seq（供会话详情弹窗）
    message_seq INTEGER NULL,
    -- 协议快照（anthropic/openai/gemini）：命中率分母的 anthropic 加法项依据
    provider TEXT NULL,
    -- 服务商配置 id 快照（写入时记，服务商删除/改名不回写历史行）
    provider_id TEXT NULL,
    model_name TEXT NULL,
    prompt_tokens INTEGER NULL,
    completion_tokens INTEGER NULL,
    total_tokens INTEGER NULL,
    cache_read_tokens INTEGER NULL,
    cache_creation_tokens INTEGER NULL,
    first_token_ms INTEGER NULL,
    duration_ms INTEGER NULL,
    -- 请求完成落库时刻（统计时间轴与桶归属依据）
    created_at_ms INTEGER NOT NULL
  )
`,
    `CREATE INDEX IF NOT EXISTS idx_usage_record_created_at
    ON usage_record(created_at_ms)
`,
    `CREATE INDEX IF NOT EXISTS idx_usage_record_session
    ON usage_record(session_id)
`,
] as const;

/** vfs-content-blob.sql 的幂等 DDL 语句序列（执行顺序 = 文件内顺序）。 */
export const VFS_CONTENT_BLOB_SCHEMA_STATEMENTS: readonly string[] = [
    `CREATE TABLE IF NOT EXISTS vfs_content_blob (
  content_hash TEXT NOT NULL PRIMARY KEY,
  encoding TEXT NOT NULL CHECK (encoding IN ('zlib', 'zlib-b64')),
  bytes BLOB NOT NULL,
  byte_len INTEGER NOT NULL,
  ref_count INTEGER NOT NULL DEFAULT 0 CHECK (ref_count >= 0)
) WITHOUT ROWID
`,
] as const;

/** vfs-revision.sql 的幂等 DDL 语句序列（执行顺序 = 文件内顺序）。 */
export const VFS_REVISION_SCHEMA_STATEMENTS: readonly string[] = [
    `CREATE TABLE IF NOT EXISTS vfs_revision (
  version INTEGER PRIMARY KEY,            -- 全局递增，全库唯一
  path TEXT NOT NULL,                     -- 版本行直接记路径；与 vfs_entry 同一坐标系（含 /workplace 段）
  status TEXT NOT NULL CHECK (status IN ('active','deleted')),
  mtime_ms INTEGER NOT NULL,
  content_hash TEXT,                      -- deleted 墓碑为 NULL
  source TEXT NOT NULL,                   -- 来源：user | agent
  CHECK (NOT (status = 'active' AND content_hash IS NULL))
) WITHOUT ROWID
`,
    `CREATE TRIGGER IF NOT EXISTS trg_revision_insert_inc_blob_ref
AFTER INSERT ON vfs_revision
WHEN NEW.content_hash IS NOT NULL
BEGIN
  UPDATE vfs_content_blob SET ref_count = ref_count + 1
  WHERE content_hash = NEW.content_hash;
END;
`,
    `DROP TRIGGER IF EXISTS trg_revision_delete_dec_blob_ref
`,
    `DROP TRIGGER IF EXISTS trg_revision_update_transfer_blob_ref
`,
    `DROP TRIGGER IF EXISTS trg_revision_delete_dec_blob_ref_v2
`,
    `DROP TRIGGER IF EXISTS trg_revision_update_transfer_blob_ref_v2
`,
    `CREATE TRIGGER IF NOT EXISTS trg_revision_delete_dec_blob_ref_v2
AFTER DELETE ON vfs_revision
WHEN OLD.content_hash IS NOT NULL
BEGIN
  UPDATE vfs_content_blob
  SET ref_count = ref_count - 1
  WHERE content_hash = OLD.content_hash;
  DELETE FROM vfs_content_blob
  WHERE content_hash = OLD.content_hash AND ref_count <= 0
    AND NOT EXISTS (SELECT 1 FROM vfs_entry WHERE content_hash = OLD.content_hash);
END;
`,
    `CREATE TRIGGER IF NOT EXISTS trg_revision_update_transfer_blob_ref_v2
AFTER UPDATE OF content_hash ON vfs_revision
WHEN OLD.content_hash IS NOT NEW.content_hash
BEGIN
  UPDATE vfs_content_blob SET ref_count = ref_count - 1
  WHERE content_hash = OLD.content_hash AND OLD.content_hash IS NOT NULL;
  DELETE FROM vfs_content_blob
  WHERE content_hash = OLD.content_hash AND ref_count <= 0 AND OLD.content_hash IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM vfs_entry WHERE content_hash = OLD.content_hash);
  UPDATE vfs_content_blob SET ref_count = ref_count + 1
  WHERE content_hash = NEW.content_hash AND NEW.content_hash IS NOT NULL;
END;
`,
] as const;

/** vfs.sql 的幂等 DDL 语句序列（执行顺序 = 文件内顺序）。 */
export const VFS_SCHEMA_STATEMENTS: readonly string[] = [
    `CREATE TABLE IF NOT EXISTS vfs_entry (
  entry_id INTEGER PRIMARY KEY AUTOINCREMENT,   -- 内部行号，迁移后仅仓储层内部使用，不再被检查点/历史引用
  path TEXT NOT NULL UNIQUE,                    -- 全局唯一，就是对外路径
  parent_path TEXT NOT NULL DEFAULT '',         -- 父目录绝对路径 = dirname(path)；唯一特例：根行(/)自身 parent_path 为空串（与 DEFAULT 一致）。
                                                -- 第一层行的 parent_path = '/'（如 /meta → '/'）；根层列目录谓词 = WHERE parent_path = '/'（根行自身不出现在任何列目录结果里）
  entry_kind TEXT NOT NULL DEFAULT 'file' CHECK (entry_kind IN ('file','directory')),
  content_hash TEXT,                            -- 目录行恒为 NULL；文件行在当前版本为删除墓碑时为 NULL（已删状态），其余恒非 NULL
  head_version INTEGER NOT NULL DEFAULT 0,      -- 当前版本号（全局版本）；0 表示该文件行尚无任何版本
  mtime_ms INTEGER NOT NULL,
  rule_json TEXT NULL                           -- 工作区规则（目录：启用/排序/取头取尾/填充方式；文件：纳入方式）。是条目上的附加信息：文件树管理器只原样存取，内容归规则管理器解释。NULL = 没设过，按默认行为走；默认值不落库
)
`,
] as const;

/** website.sql 的幂等 DDL 语句序列（执行顺序 = 文件内顺序）。 */
export const WEBSITE_SCHEMA_STATEMENTS: readonly string[] = [
    `CREATE TABLE IF NOT EXISTS web_site (
    id TEXT NOT NULL PRIMARY KEY,
    display_name TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    auth_type TEXT NOT NULL,
    config_json TEXT NOT NULL,
    request_json TEXT NOT NULL,
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL
)
`,
] as const;

/** workplace.sql 的幂等 DDL 语句序列（执行顺序 = 文件内顺序）。 */
export const WORKPLACE_SCHEMA_STATEMENTS: readonly string[] = [
    `CREATE TABLE IF NOT EXISTS workplace_dir_rule (
    dir_path TEXT PRIMARY KEY,
    rule_enabled INTEGER NOT NULL DEFAULT 1 CHECK (rule_enabled IN (0, 1)),
    sort_field TEXT NOT NULL DEFAULT 'name' CHECK (sort_field IN ('name', 'created', 'updated', 'smart')),
    sort_order TEXT NOT NULL DEFAULT 'asc' CHECK (sort_order IN ('asc', 'desc')),
    head_count INTEGER NOT NULL DEFAULT 0 CHECK (head_count >= 0),
    tail_count INTEGER NOT NULL DEFAULT 1000 CHECK (tail_count >= 0),
    fill_policy TEXT NOT NULL DEFAULT 'header' CHECK (fill_policy IN ('hidden', 'filename', 'header', 'full'))
)
`,
    `CREATE TABLE IF NOT EXISTS workplace_file_rule (
    path TEXT PRIMARY KEY,
    inclusion_mode TEXT NOT NULL DEFAULT 'auto' CHECK (inclusion_mode IN ('auto', 'show', 'hide'))
)
`,
] as const;
