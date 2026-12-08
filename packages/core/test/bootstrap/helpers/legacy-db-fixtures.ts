/**
 * 构造 v1.0.x 风格缺列表，用于 schema 列对齐（T-B3）集成测试。
 */

import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { Hash } from "../../../src/internal/common/hash.js";
import { Random } from "../../../src/internal/common/random.js";
import { SerializationEncode } from "../../../src/internal/common/serialization/encode.js";
import { agentDefinitionSchema } from "../../../src/internal/domain/model/agent/agent-definition.schema.js";
import type { AgentDefinition } from "../../../src/internal/domain/model/agent/agent-definition.js";
import { ZlibCodec } from "../../../src/internal/domain/component/common/zlib-codec.js";
import { encodeZlibConcatPack } from "../../helpers/pack-fixtures.js";

export const LEGACY_DB_NOW_MS = 1_700_000_000_000;

const DEFAULT_SETTINGS_JSON = JSON.stringify({
    schemaVersion: 1,
    contextWindowTokens: 128_000,
    sampling: { enabled: false },
});

/** 向 legacy llm_saved_model 写入 openai 两行测试数据。 */
export async function seedLegacySavedModelRows(conn: TdbcConnection): Promise<void> {
    await conn.execute(
        `INSERT INTO llm_provider ( id, protocol, base_url, display_name, secret_ref, headers_json, is_builtin, created_at_ms,
    updated_at_ms )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
            "openai",
            "openai",
            "https://api.openai.com/v1",
            "OpenAI",
            null,
            "{}",
            1,
            LEGACY_DB_NOW_MS,
            LEGACY_DB_NOW_MS,
        ],
    );
    await conn.execute(
        `INSERT INTO llm_saved_model ( provider_id, vendor_model_id, display_name, settings_json, created_at_ms, updated_at_ms )
    VALUES (?, ?, ?, ?, ?, ?)`,
        [
            "openai",
            "gpt-4o",
            "openai/gpt-4o",
            DEFAULT_SETTINGS_JSON,
            LEGACY_DB_NOW_MS,
            LEGACY_DB_NOW_MS,
        ],
    );
    await conn.execute(
        `INSERT INTO llm_saved_model ( provider_id, vendor_model_id, display_name, settings_json, created_at_ms, updated_at_ms )
    VALUES (?, ?, ?, ?, ?, ?)`,
        [
            "openai",
            "gpt-4o-mini",
            "写作专用",
            DEFAULT_SETTINGS_JSON,
            LEGACY_DB_NOW_MS,
            LEGACY_DB_NOW_MS,
        ],
    );
}


/** v1.0.7 风格 chat_session（无 user_vfs_pending_json）。 */
export async function execLegacyV107ChatDdl(conn: TdbcConnection): Promise<void> {
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS chat_session (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      title TEXT,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL
    )
  `);
    await conn.execute(`
    CREATE INDEX IF NOT EXISTS idx_chat_session_project
      ON chat_session(project_id)
  `);
}

/** v1.0.7 风格 chat_message（无 hidden）。 */
export async function execLegacyChatMessageWithoutHidden(
    conn: TdbcConnection,
): Promise<void> {
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS chat_message (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      role TEXT NOT NULL,
      content_json TEXT NOT NULL,
      provider TEXT,
      raw_json TEXT,
      created_at_ms INTEGER NOT NULL,
      UNIQUE (session_id, seq)
    )
  `);
}

/** v7 风格 chat_message（有 hidden/usage 列，无 cache_read_tokens/cache_creation_tokens/model_name）。 */
export async function execLegacyV7ChatMessageDdl(
    conn: TdbcConnection,
): Promise<void> {
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS chat_message (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      role TEXT NOT NULL,
      content_json TEXT NOT NULL,
      provider TEXT,
      raw_json TEXT,
      created_at_ms INTEGER NOT NULL,
      hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),
      attachments_json TEXT NULL,
      prompt_tokens INTEGER,
      completion_tokens INTEGER,
      total_tokens INTEGER,
      UNIQUE (session_id, seq)
    )
  `);
}

/** 旧 vfs_entry（无 entry_kind / head_version）。 */
export async function execLegacyVfsEntryTable(conn: TdbcConnection): Promise<void> {
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS vfs_entry (
      path TEXT PRIMARY KEY,
      content TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      mtime_ms INTEGER NOT NULL,
      storage_kind TEXT NOT NULL DEFAULT 'inline',
      external_uri TEXT
    )
  `);
    await conn.execute(`
    CREATE INDEX IF NOT EXISTS idx_vfs_entry_path_prefix ON vfs_entry(path)
  `);
}

/** legacy llm_saved_model（复合主键，无 id / model_name）。 */
export async function execLegacySavedModelTable(conn: TdbcConnection): Promise<void> {
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS llm_provider (
      id TEXT PRIMARY KEY,
      protocol TEXT NOT NULL CHECK (protocol IN ('openai', 'anthropic', 'gemini')),
      base_url TEXT NOT NULL,
      display_name TEXT,
      secret_ref TEXT,
      headers_json TEXT NOT NULL DEFAULT '{}',
      is_builtin INTEGER NOT NULL DEFAULT 0,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL
    )
  `);
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS llm_saved_model (
      provider_id TEXT NOT NULL,
      vendor_model_id TEXT NOT NULL,
      display_name TEXT,
      settings_json TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL,
      PRIMARY KEY (provider_id, vendor_model_id),
      FOREIGN KEY (provider_id) REFERENCES llm_provider(id) ON DELETE CASCADE
    )
  `);
}

/**
 * `chat_project` 带 legacy 项目智能体配置残留：未走 project-agent-config-cleanup-v1
 * （v1.4.27 前形态，列非 NULL）。
 */
export async function execLegacyChatProjectWithAgentConfig(
    conn: TdbcConnection,
): Promise<void> {
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS chat_project (
      id TEXT PRIMARY KEY,
      display_name TEXT,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL,
      agent_config_json TEXT NULL
    )
  `);
    await conn.execute(
        `INSERT INTO chat_project (id, display_name, created_at_ms, updated_at_ms, agent_config_json)
    VALUES (?, ?, ?, ?, ?)`,
        [
            "legacy-project",
            "旧项目",
            LEGACY_DB_NOW_MS,
            LEGACY_DB_NOW_MS,
            JSON.stringify({ agentId: "builtin-writer" }),
        ],
    );
}

/** pre-C3 worktree_* 规则表（物理旧名）。 */
export async function execLegacyWorktreeRuleTables(
    conn: TdbcConnection,
): Promise<void> {
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS worktree_dir_rule (
      scope_key TEXT NOT NULL,
      logical_path TEXT NOT NULL,
      rule_enabled INTEGER NOT NULL DEFAULT 1,
      sort_field TEXT NOT NULL DEFAULT 'name',
      sort_order TEXT NOT NULL DEFAULT 'asc',
      head_count INTEGER NOT NULL DEFAULT 0,
      tail_count INTEGER NOT NULL DEFAULT 1000,
      fill_policy TEXT NOT NULL DEFAULT 'hidden',
      PRIMARY KEY (scope_key, logical_path)
    )
  `);
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS worktree_file_rule (
      scope_key TEXT NOT NULL,
      logical_path TEXT NOT NULL,
      inclusion_mode TEXT NOT NULL DEFAULT 'auto',
      PRIMARY KEY (scope_key, logical_path)
    )
  `);
    await conn.execute(
        `CREATE INDEX IF NOT EXISTS idx_worktree_dir_scope ON worktree_dir_rule(scope_key)`,
    );
    await conn.execute(
        `CREATE INDEX IF NOT EXISTS idx_worktree_file_scope ON worktree_file_rule(scope_key)`,
    );
}

/** 向 legacy worktree_* 写入一条 dir + file 规则（T-R4）。 */
export async function seedLegacyWorktreeRuleRows(
    conn: TdbcConnection,
    scopeKey = "project:legacy-wp",
): Promise<void> {
    await conn.execute(
        `INSERT INTO worktree_dir_rule ( scope_key, logical_path, rule_enabled, sort_field, sort_order, head_count, tail_count,
    fill_policy )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [scopeKey, "/", 1, "name", "asc", 0, 1000, "hidden"],
    );
    await conn.execute(
        `INSERT INTO worktree_file_rule (scope_key, logical_path, inclusion_mode)
    VALUES (?, ?, ?)`,
        [scopeKey, "/readme.md", "force"],
    );
}

// ---------------------------------------------------------------------------
// 五域旧形态夹具（vfs-unified-path-v1 迁移测试，T-MIG1/2/3/5 与 T-SK2 共用）。
//
// 造出 spec §6.1 列出的全部脏行样例形态：悬空指针（revision 行不存在）、悬空 head
// （entry.head_version 指向不存在的 version）、NULL 快照（孤儿版本的指针快照为空）、
// 孤儿且无指针引用的版本、锚点会话行已删无法补出路径（S-10）；另含 pack 成员
// （被引用的 active 版本 blob 缺失在 pack 内 → 步骤 9 抽回；零引用成员不物化）、
// blob 计数偏高行、中文技能目录（global/project 两域同名）、name 合规但目录名
// 不一致的技能、tools 引用退役 "agent" 工具的 agent_definition 行。
//
// revision 行的 mtime 递增编排决定全局重编号顺序（步骤 2 按 mtime, entry_id, version
// 排序发号），新号常量在常量区给出、供测试逐条断言。
// ---------------------------------------------------------------------------

/** 五域夹具的固定 id 与内容明文（hash 用 Hash.sha256Hex，与生产同源）。 */
export const FIVE_DOMAIN = {
    projectId: "proj-1",
    sessionId: "sess-1",
    sessionIdB: "sess-2",
    /** chat_session 无此行——其锚点/指针是 S-10「锚点会话行已删」脏样例。 */
    sessionGoneId: "sess-gone",
    plains: {
        g1: "global 笔记正文",
        skG: "---\nname: 翻译技能\ndescription: 全局翻译\n---\n\n技能正文",
        skGOld: "翻译技能旧版正文",
        skP: "---\nname: 翻译技能\ndescription: 项目翻译\n---\n\n项目副本正文",
        skLn: "---\nname: other-legal\ndescription: 目录名不一致\n---\n\n正文",
        skOk: "---\nname: okskill\ndescription: 合规且一致\n---\n\n正文",
        skMix: "---\nname: mixed_dir\ndescription: 含下划线不合规\n---\n\n正文",
        p1: "项目工作区主角正文",
        r1: "项目 meta 规范正文",
        s1a: "大纲第一版",
        s1b: "大纲第二版",
        t1: "临时文件正文",
        s2: "章节正文",
        /** 孤儿且被指针引用（快照有值）→ rev_map 保留；blob 缺失、正文在 pack 内。 */
        orphanKept: "孤儿被指针引用的版本正文（pack 内）",
        /** 孤儿且无任何指针引用 → 丢弃（2138 型）。 */
        orphanLost: "孤儿无指针丢弃正文",
        /** 孤儿且唯一指针快照 NULL → 丢弃（76 型）。 */
        orphanNull: "孤儿快照NULL丢弃正文",
        /** 孤儿且唯一指针的锚点会话行已删 → 丢弃（S-10 型）。 */
        orphanSessionGone: "孤儿会话行已删丢弃正文",
        /** 零引用 pack 成员 → 不物化（323 型）。 */
        unusedPack: "零引用打包成员正文",
        /** 无引用 blob 行 → 步骤 10 清理（609 型）。 */
        blobOrphan: "无引用blob正文",
    },
} as const;

/** 全局重编号的旧 revision 行（mtime, entryId, version, hash）与新号对照——排序键即发号序。 */
export const FIVE_DOMAIN_REVISION_SEQ: ReadonlyArray<{ entryId: number; version: number; mtime: number; hash: string; newVersion: number }> = [
    { entryId: 2, version: 1, mtime: 2000, hash: "g1", newVersion: 1 },
    { entryId: 7, version: 1, mtime: 3000, hash: "skGOld", newVersion: 2 },
    { entryId: 7, version: 2, mtime: 3500, hash: "skG", newVersion: 3 },
    { entryId: 9, version: 1, mtime: 4000, hash: "skLn", newVersion: 4 },
    { entryId: 11, version: 1, mtime: 5000, hash: "skOk", newVersion: 5 },
    { entryId: 13, version: 1, mtime: 6000, hash: "skMix", newVersion: 6 },
    { entryId: 16, version: 1, mtime: 7000, hash: "p1", newVersion: 7 },
    { entryId: 20, version: 1, mtime: 8000, hash: "skP", newVersion: 8 },
    { entryId: 21, version: 1, mtime: 8500, hash: "r1", newVersion: 9 },
    { entryId: 23, version: 1, mtime: 9000, hash: "s1a", newVersion: 10 },
    { entryId: 23, version: 2, mtime: 9500, hash: "s1b", newVersion: 11 },
    { entryId: 25, version: 1, mtime: 10000, hash: "t1", newVersion: 12 },
    { entryId: 27, version: 1, mtime: 11000, hash: "s2", newVersion: 13 },
    { entryId: 9001, version: 1, mtime: 12000, hash: "orphanKept", newVersion: 14 },
    { entryId: 9002, version: 1, mtime: 12500, hash: "orphanLost", newVersion: -1 },
    { entryId: 9003, version: 1, mtime: 13000, hash: "orphanNull", newVersion: -1 },
    { entryId: 9004, version: 1, mtime: 13500, hash: "orphanSessionGone", newVersion: -1 },
];

/** 五域旧形态 DDL：旧 vfs_entry / vfs_revision（含 v19 旧 blob 触发器）/ 指针表 / pack 两表 / 旧规则表 / agent_definition。 */
export async function execFiveDomainLegacyDdl(conn: TdbcConnection): Promise<void> {
    // chat 两表与 blob / file_cache 用 canonical 形态（五域时代已定型，bootstrap DDL 对其 no-op）；
    // seed 在 bootstrap 之前灌行，这几张表必须先建出来。
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS chat_project (
      id TEXT NOT NULL PRIMARY KEY,
      name TEXT NOT NULL,
      agent_config_json TEXT NULL,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL,
      deleted_at_ms INTEGER NULL
    )
  `);
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS chat_session (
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
  `);
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS vfs_content_blob (
      content_hash TEXT NOT NULL PRIMARY KEY,
      encoding TEXT NOT NULL CHECK (encoding IN ('zlib', 'zlib-b64')),
      bytes BLOB NOT NULL,
      byte_len INTEGER NOT NULL,
      ref_count INTEGER NOT NULL DEFAULT 0 CHECK (ref_count >= 0)
    ) WITHOUT ROWID
  `);
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS session_file_cache_entry (
      session_id TEXT NOT NULL,
      key TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      mtime_ms INTEGER NOT NULL,
      PRIMARY KEY (session_id, key)
    )
  `);
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS vfs_entry (
      entry_id INTEGER PRIMARY KEY AUTOINCREMENT,
      scope_key TEXT NOT NULL,
      path TEXT NOT NULL,
      content_hash TEXT NULL,
      head_version INTEGER NOT NULL DEFAULT 1,
      mtime_ms INTEGER NOT NULL,
      entry_kind TEXT NOT NULL DEFAULT 'file' CHECK (entry_kind IN ('file', 'directory')),
      content TEXT NULL,
      UNIQUE(scope_key, path)
    )
  `);
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS vfs_revision (
      entry_id INTEGER NOT NULL,
      version INTEGER NOT NULL CHECK (version >= 1),
      status TEXT NOT NULL CHECK (status IN ('active', 'deleted')),
      mtime_ms INTEGER NOT NULL,
      content_hash TEXT NULL,
      ref_count INTEGER NOT NULL DEFAULT 0 CHECK (ref_count >= 0),
      PRIMARY KEY (entry_id, version),
      CHECK (NOT (status = 'active' AND content_hash IS NULL))
    ) WITHOUT ROWID
  `);
    // v19 旧 blob 触发器（搬行期间新表必须无触发器、迁移体重建表的时序契约即为此设计）。
    await conn.execute(`
    CREATE TRIGGER IF NOT EXISTS trg_revision_insert_inc_blob_ref
    AFTER INSERT ON vfs_revision
    WHEN NEW.content_hash IS NOT NULL
    BEGIN
      UPDATE vfs_content_blob SET ref_count = ref_count + 1
      WHERE content_hash = NEW.content_hash;
    END
  `);
    await conn.execute(`
    CREATE TRIGGER IF NOT EXISTS trg_revision_delete_dec_blob_ref_v2
    AFTER DELETE ON vfs_revision
    WHEN OLD.content_hash IS NOT NULL
    BEGIN
      UPDATE vfs_content_blob
      SET ref_count = ref_count - 1
      WHERE content_hash = OLD.content_hash;
      DELETE FROM vfs_content_blob
      WHERE content_hash = OLD.content_hash AND ref_count <= 0
        AND NOT EXISTS (SELECT 1 FROM vfs_entry WHERE content_hash = OLD.content_hash);
    END
  `);
    await conn.execute(`
    CREATE TRIGGER IF NOT EXISTS trg_revision_update_transfer_blob_ref_v2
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
    END
  `);
    await conn.execute(`
    CREATE INDEX IF NOT EXISTS idx_vfs_entry_content_hash
      ON vfs_entry(content_hash) WHERE content_hash IS NOT NULL
  `);
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS message_checkpoint (
      session_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL,
      PRIMARY KEY (session_id, message_id)
    ) WITHOUT ROWID
  `);
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS message_checkpoint_file (
      session_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      entry_id INTEGER NOT NULL,
      revision_version INTEGER NOT NULL CHECK (revision_version >= 1),
      path TEXT NULL,
      PRIMARY KEY (session_id, message_id, entry_id)
    ) WITHOUT ROWID
  `);
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS vfs_content_pack (
      pack_id INTEGER PRIMARY KEY AUTOINCREMENT,
      entry_id INTEGER NOT NULL,
      format TEXT NOT NULL CHECK (format IN ('zlib-concat-v1','fossil-chain-v1')),
      bytes BLOB NOT NULL,
      byte_len INTEGER NOT NULL,
      member_count INTEGER NOT NULL,
      created_at_ms INTEGER NOT NULL
    )
  `);
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS vfs_content_pack_member (
      content_hash TEXT NOT NULL PRIMARY KEY,
      pack_id INTEGER NOT NULL,
      offset INTEGER NOT NULL,
      length INTEGER NOT NULL,
      compressed_byte_len INTEGER NOT NULL
    ) WITHOUT ROWID
  `);
    await conn.execute(`
    CREATE INDEX IF NOT EXISTS idx_vfs_content_pack_member_pack
      ON vfs_content_pack_member(pack_id)
  `);
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS workplace_dir_rule (
      scope_key TEXT NOT NULL,
      logical_path TEXT NOT NULL,
      rule_enabled INTEGER NOT NULL DEFAULT 1 CHECK (rule_enabled IN (0, 1)),
      sort_field TEXT NOT NULL DEFAULT 'name' CHECK (sort_field IN ('name', 'created', 'updated', 'smart')),
      sort_order TEXT NOT NULL DEFAULT 'asc' CHECK (sort_order IN ('asc', 'desc')),
      head_count INTEGER NOT NULL DEFAULT 0 CHECK (head_count >= 0),
      tail_count INTEGER NOT NULL DEFAULT 1000 CHECK (tail_count >= 0),
      fill_policy TEXT NOT NULL DEFAULT 'header' CHECK (fill_policy IN ('hidden', 'filename', 'header', 'full')),
      PRIMARY KEY (scope_key, logical_path)
    )
  `);
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS workplace_file_rule (
      scope_key TEXT NOT NULL,
      logical_path TEXT NOT NULL,
      inclusion_mode TEXT NOT NULL DEFAULT 'auto' CHECK (inclusion_mode IN ('auto', 'show', 'hide')),
      PRIMARY KEY (scope_key, logical_path)
    )
  `);
    // 两个与主键重复的冗余索引（迁移步骤 11 只显式 DROP skills 的这条——workplace 两表随重建消失）。
    await conn.execute("CREATE INDEX IF NOT EXISTS idx_workplace_dir_scope ON workplace_dir_rule(scope_key)");
    await conn.execute("CREATE INDEX IF NOT EXISTS idx_workplace_file_scope ON workplace_file_rule(scope_key)");
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS skill_disabled_rule (
      scope_key TEXT NOT NULL,
      skill_name TEXT NOT NULL,
      PRIMARY KEY (scope_key, skill_name)
    )
  `);
    await conn.execute("CREATE INDEX IF NOT EXISTS idx_skill_disabled_scope ON skill_disabled_rule(scope_key)");
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS agent_definition (
      agent_id TEXT NOT NULL PRIMARY KEY,
      prompts_json TEXT NOT NULL CHECK (prompts_json IS NULL OR json_valid(prompts_json)),
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL
    )
  `);
}

/** 向五域旧形态灌入全部行：五域 entry/revision、blob、指针与脏行样例、pack、规则、中文技能、agent 行。 */
export async function seedFiveDomainLegacyRows(conn: TdbcConnection): Promise<void> {
    const now = LEGACY_DB_NOW_MS;
    const hashOf = (key: keyof typeof FIVE_DOMAIN.plains): string => Hash.sha256Hex(FIVE_DOMAIN.plains[key]);
    const putBlob = async (key: keyof typeof FIVE_DOMAIN.plains, refCount: number): Promise<void> => {
        const compressed = ZlibCodec.compress(new TextEncoder().encode(FIVE_DOMAIN.plains[key]));
        await conn.execute(
            "INSERT INTO vfs_content_blob (content_hash, encoding, bytes, byte_len, ref_count) VALUES (?, 'zlib', ?, ?, ?)",
            [hashOf(key), compressed, compressed.byteLength, refCount],
        );
    };
    const putEntry = async (entryId: number, scopeKey: string, path: string, kind: "file" | "directory", contentHash: string | null, headVersion: number, mtime: number): Promise<void> => {
        await conn.execute(
            "INSERT INTO vfs_entry (entry_id, scope_key, path, content_hash, head_version, mtime_ms, entry_kind, content) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)",
            [entryId, scopeKey, path, contentHash, headVersion, mtime, kind],
        );
    };
    const putRevision = async (entryId: number, version: number, mtime: number, hashKey: keyof typeof FIVE_DOMAIN.plains | null, refCount: number): Promise<void> => {
        await conn.execute(
            "INSERT INTO vfs_revision (entry_id, version, status, mtime_ms, content_hash, ref_count) VALUES (?, ?, 'active', ?, ?, ?)",
            [entryId, version, mtime, hashKey == null ? null : hashOf(hashKey), refCount],
        );
    };

    // blob 先灌（旧 INSERT 触发器随后随 revision 行自动 +1 计数）；orphanKept / unusedPack
    // 是 pack 成员（blob 缺失）；blobOrphan 是无引用 blob 行；orphanNull 的 blob 造出来
    //（其版本被丢弃后由步骤 10 清理）。skG / skP 是两域翻译技能的 head 明文——迁移步骤 7
    // 改写 frontmatter 要读它，缺失 = 正文真丢（校验② fail-fast 的正确行为）。
    await putBlob("g1", 0);
    await putBlob("skG", 0);
    await putBlob("skGOld", 0);
    await putBlob("skLn", 0);
    await putBlob("skOk", 0);
    await putBlob("skMix", 0);
    await putBlob("skP", 0);
    await putBlob("p1", 0);
    await putBlob("r1", 0);
    await putBlob("s1a", 0);
    await putBlob("s1b", 0);
    await putBlob("t1", 0);
    await putBlob("s2", 0);
    await putBlob("orphanLost", 0);
    await putBlob("orphanNull", 0);
    await putBlob("orphanSessionGone", 0);
    await putBlob("blobOrphan", 0);

    // 五域 entry 行（head_version 含两行悬空：entry 16 head=5、entry 25 head=3——两者都只有 version 1）。
    await putEntry(1, "global", "", "directory", null, 1, now + 1);
    await putEntry(2, "global", "/笔记.md", "file", hashOf("g1"), 1, now + 2);
    await putEntry(3, "global", "/故事", "directory", null, 1, now + 3);
    await putEntry(4, "global:meta", "/meta", "directory", null, 1, now + 4);
    await putEntry(5, "global:meta", "/meta/skills", "directory", null, 1, now + 5);
    await putEntry(6, "global:meta", "/meta/skills/翻译技能", "directory", null, 1, now + 6);
    await putEntry(7, "global:meta", "/meta/skills/翻译技能/SKILL.md", "file", hashOf("skG"), 2, now + 7);
    await putEntry(8, "global:meta", "/meta/skills/legal-name", "directory", null, 1, now + 8);
    await putEntry(9, "global:meta", "/meta/skills/legal-name/SKILL.md", "file", hashOf("skLn"), 1, now + 9);
    await putEntry(10, "global:meta", "/meta/skills/okskill", "directory", null, 1, now + 10);
    await putEntry(11, "global:meta", "/meta/skills/okskill/SKILL.md", "file", hashOf("skOk"), 1, now + 11);
    await putEntry(12, "global:meta", "/meta/skills/mixed_dir", "directory", null, 1, now + 12);
    await putEntry(13, "global:meta", "/meta/skills/mixed_dir/SKILL.md", "file", hashOf("skMix"), 1, now + 13);
    await putEntry(14, `project:${FIVE_DOMAIN.projectId}`, "", "directory", null, 1, now + 14);
    await putEntry(15, `project:${FIVE_DOMAIN.projectId}`, "/故事", "directory", null, 1, now + 15);
    await putEntry(16, `project:${FIVE_DOMAIN.projectId}`, "/故事/主角.md", "file", hashOf("p1"), 5, now + 16);
    await putEntry(17, `project:${FIVE_DOMAIN.projectId}:meta`, "/meta", "directory", null, 1, now + 17);
    await putEntry(18, `project:${FIVE_DOMAIN.projectId}:meta`, "/meta/skills", "directory", null, 1, now + 18);
    await putEntry(19, `project:${FIVE_DOMAIN.projectId}:meta`, "/meta/skills/翻译技能", "directory", null, 1, now + 19);
    await putEntry(20, `project:${FIVE_DOMAIN.projectId}:meta`, "/meta/skills/翻译技能/SKILL.md", "file", hashOf("skP"), 1, now + 20);
    await putEntry(21, `project:${FIVE_DOMAIN.projectId}:meta`, "/meta/规范.md", "file", hashOf("r1"), 1, now + 21);
    await putEntry(22, `session:${FIVE_DOMAIN.projectId}:${FIVE_DOMAIN.sessionId}`, "", "directory", null, 1, now + 22);
    await putEntry(23, `session:${FIVE_DOMAIN.projectId}:${FIVE_DOMAIN.sessionId}`, "/大纲.md", "file", hashOf("s1b"), 2, now + 23);
    await putEntry(24, `session:${FIVE_DOMAIN.projectId}:${FIVE_DOMAIN.sessionId}`, "/tmp", "directory", null, 1, now + 24);
    await putEntry(25, `session:${FIVE_DOMAIN.projectId}:${FIVE_DOMAIN.sessionId}`, "/tmp/scratch.md", "file", hashOf("t1"), 3, now + 25);
    await putEntry(26, `session:${FIVE_DOMAIN.projectId}:${FIVE_DOMAIN.sessionIdB}`, "", "directory", null, 1, now + 26);
    await putEntry(27, `session:${FIVE_DOMAIN.projectId}:${FIVE_DOMAIN.sessionIdB}`, "/章节.md", "file", hashOf("s2"), 1, now + 28);
    // head_version=0 型文件行：无任何 revision（迁移后保持 head_version=0，S-4 回滚语义的数据基础）。
    await putEntry(28, `session:${FIVE_DOMAIN.projectId}:${FIVE_DOMAIN.sessionId}`, "/空文件.md", "file", null, 1, now + 29);

    // revision 行（旧 INSERT 触发器自动累计 blob.ref_count）。
    for (const row of FIVE_DOMAIN_REVISION_SEQ) await putRevision(row.entryId, row.version, row.mtime, row.hash as keyof typeof FIVE_DOMAIN.plains, 1);
    // blob 计数偏高形态（真机 150 个偏高 hash 的同型）：手动 +1，迁移步骤 10 重算归真。
    await conn.execute("UPDATE vfs_content_blob SET ref_count = ref_count + 1 WHERE content_hash = ?", [hashOf("s1b")]);

    // 检查点锚点 + 指针（含悬空指针 / NULL 快照 / 会话行已删三类脏样例与 /tmp 快照）。
    const anchor = async (sessionId: string, messageId: string): Promise<void> => {
        await conn.execute("INSERT INTO message_checkpoint (session_id, message_id, created_at_ms) VALUES (?, ?, ?)", [sessionId, messageId, now + 100]);
    };
    const pointer = async (sessionId: string, messageId: string, entryId: number, version: number, snapshot: string | null): Promise<void> => {
        await conn.execute("INSERT INTO message_checkpoint_file (session_id, message_id, entry_id, revision_version, path) VALUES (?, ?, ?, ?, ?)", [sessionId, messageId, entryId, version, snapshot]);
    };
    await anchor(FIVE_DOMAIN.sessionId, "msg-1");
    await pointer(FIVE_DOMAIN.sessionId, "msg-1", 23, 2, "/大纲.md");
    await pointer(FIVE_DOMAIN.sessionId, "msg-1", 25, 1, "/tmp/scratch.md");
    await pointer(FIVE_DOMAIN.sessionId, "msg-1", 9001, 1, "/被删文件.md");
    await pointer(FIVE_DOMAIN.sessionId, "msg-1", 777, 9, "/幽灵1.md");
    await anchor(FIVE_DOMAIN.sessionId, "msg-2");
    await pointer(FIVE_DOMAIN.sessionId, "msg-2", 23, 2, "/大纲.md");
    await pointer(FIVE_DOMAIN.sessionId, "msg-2", 9003, 1, null);
    await pointer(FIVE_DOMAIN.sessionId, "msg-2", 888, 4, "/幽灵2.md");
    // M3-18：同一孤儿版本 (9001,1) 被第二个锚点以**不同快照**引用——rev_map.path 按
    // (session_id, message_id) 定序取第一条（msg-1 的 /被删文件.md）；本锚点的 payload
    // 反解按自身快照 /重命名后的文件.md 换算，不依赖 rev_map.path 单值。
    await pointer(FIVE_DOMAIN.sessionId, "msg-2", 9001, 1, "/重命名后的文件.md");
    await anchor(FIVE_DOMAIN.sessionIdB, "msg-s2");
    await pointer(FIVE_DOMAIN.sessionIdB, "msg-s2", 27, 1, "/章节.md");
    await anchor(FIVE_DOMAIN.sessionGoneId, "msg-g1");
    await pointer(FIVE_DOMAIN.sessionGoneId, "msg-g1", 9004, 1, "/会话没了.md");
    await pointer(FIVE_DOMAIN.sessionGoneId, "msg-g1", 999, 1, "/幽灵3.md");

    // pack：orphanKept（被新表引用 → 步骤 9 抽回）+ unusedPack（零引用 → 不物化）同组 zlib-concat。
    const packBytes = encodeZlibConcatPack([new TextEncoder().encode(FIVE_DOMAIN.plains.orphanKept), new TextEncoder().encode(FIVE_DOMAIN.plains.unusedPack)]);
    if (!packBytes.ok) throw packBytes.error;
    await conn.execute(
        "INSERT INTO vfs_content_pack (entry_id, format, bytes, byte_len, member_count, created_at_ms) VALUES (?, 'zlib-concat-v1', ?, ?, 2, ?)",
        [9001, packBytes.value.bytes, packBytes.value.bytes.byteLength, now],
    );
    const packId = Number((await conn.query<{ rowid: unknown }>("SELECT pack_id AS rowid FROM vfs_content_pack")).at(-1)!.rowid);
    for (let index = 0; index < 2; index++) {
        const key = index === 0 ? "orphanKept" : "unusedPack";
        const span = packBytes.value.spans[index]!;
        await conn.execute(
            "INSERT INTO vfs_content_pack_member (content_hash, pack_id, offset, length, compressed_byte_len) VALUES (?, ?, ?, ?, ?)",
            [hashOf(key as keyof typeof FIVE_DOMAIN.plains), packId, span.offset, span.length, span.length],
        );
    }

    // 规则行（五域键形 + 已删项目/会话的孤儿行）。
    const dirRule = async (scopeKey: string, logicalPath: string): Promise<void> => {
        await conn.execute("INSERT INTO workplace_dir_rule (scope_key, logical_path, rule_enabled, sort_field, sort_order, head_count, tail_count, fill_policy) VALUES (?, ?, 1, 'name', 'asc', 0, 1000, 'header')", [scopeKey, logicalPath]);
    };
    await dirRule("global", "/正文");
    await dirRule("global:meta", "/meta/skills/大纲循环");
    await dirRule(`project:${FIVE_DOMAIN.projectId}`, "/故事");
    await dirRule(`project:${FIVE_DOMAIN.projectId}:meta`, "/meta/规范");
    await dirRule(`session:${FIVE_DOMAIN.sessionId}`, "/正文");
    await dirRule("project:proj-gone", "/已删项目规则");
    await dirRule(`session:${FIVE_DOMAIN.sessionGoneId}`, "/已删会话规则");
    await conn.execute("INSERT INTO workplace_file_rule (scope_key, logical_path, inclusion_mode) VALUES ('global', '/笔记.md', 'show')");

    // 技能负清单：中文旧名（迁移步骤 7 经映射表改写）+ global 域同名禁用行
    //（skill-register-v1 v25 搬行的用例数据；本夹具保持旧表形态，迁移体还要读它）。
    await conn.execute("INSERT INTO skill_disabled_rule (scope_key, skill_name) VALUES (?, '翻译技能')", [`project:${FIVE_DOMAIN.projectId}`]);
    await conn.execute("INSERT INTO skill_disabled_rule (scope_key, skill_name) VALUES ('global', '翻译技能')");

    // file_cache 旧键（含旧相对路径 → 迁移步骤 11 清空）。
    await conn.execute(
        "INSERT INTO session_file_cache_entry (session_id, key, content_hash, mtime_ms) VALUES (?, ?, ?, ?)",
        [FIVE_DOMAIN.sessionId, "full:/大纲.md", hashOf("s1b"), now],
    );

    // agent_definition 三行：无 tools / deny 含退役 "agent" / allow 只含退役 "agent"
    //（迁移步骤 8 的 tools 清洗与 YAML 落盘验证数据）。
    const agentDef = (name: string, tools: AgentDefinition["tools"]): AgentDefinition => ({
        name,
        description: `${name} 的描述`,
        mode: "subagent",
        prompts: { system: `${name} 的系统提示`, persist: [], dynamic: [], workplace: "i have seen workplace" },
        tools,
    });
    const putAgentRow = async (agentId: string, def: AgentDefinition): Promise<void> => {
        const wire = SerializationEncode.encode(def, agentDefinitionSchema);
        if (!wire.ok) throw wire.error;
        await conn.execute("INSERT INTO agent_definition (agent_id, prompts_json, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?)", [agentId, JSON.stringify(wire.value), now, now]);
    };
    await putAgentRow(`agent-${Random.uuid().slice(0, 8)}`, agentDef("写作助手", undefined));
    await putAgentRow("agent-fixture-deny", agentDef("审稿助手", { deny: ["agent", "curl"] }));
    await putAgentRow("agent-fixture-allow", agentDef("研究助手", { allow: ["agent"] }));

    // chat 两表灌行（sess-gone 不建行——其锚点/指针就是 S-10 脏样例的来源）。
    await conn.execute("INSERT INTO chat_project (id, name, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?)", [FIVE_DOMAIN.projectId, "示例项目", now, now]);
    for (const sessionId of [FIVE_DOMAIN.sessionId, FIVE_DOMAIN.sessionIdB]) {
        await conn.execute("INSERT INTO chat_session (id, project_id, title, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?)", [sessionId, FIVE_DOMAIN.projectId, sessionId, now, now]);
    }

    // baseline 登记（真实老库都登记过，assertMinimumBaseline 提前放行）。
    await conn.execute("CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at_ms INTEGER NOT NULL)");
    await conn.execute("INSERT INTO schema_migrations (id, applied_at_ms) VALUES ('usage-cache-model-backfill-v1', ?)", [now]);
    await conn.execute("INSERT INTO schema_migrations (id, applied_at_ms) VALUES ('dedup-file-cache-storage-v1', ?)", [now]);
}

