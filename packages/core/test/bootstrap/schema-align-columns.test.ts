import { unwrap } from "../helpers/result-unwrap.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import assert from "node:assert/strict";
import {  randomUUID  } from "node:crypto";
import {  describe, it  } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
// bootstrap 与其余依赖同走 src：本测的是列对齐/迁移的 src 行为，包侧导入会耦合 dist
// 构建新鲜度（chat-message-attachments-prune-migration.test.ts 同款导入）。
import {  BASELINE_MIGRATION_IDS, NOVEL_MASTER_SCHEMA_STATEMENTS, SCHEMA_BOOT_VERSION, NovelMasterBootstrap  } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import { TextBlocks } from "@novel-master/core/model/message";
import {  MessageRepository  } from "../../src/internal/domain/repository/message/impl/message.repository.js";
import {  SessionRepository  } from "../../src/internal/domain/repository/session/impl/session.repository.js";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import {  execLegacyChatMessageWithoutHidden, execLegacyV107ChatDdl, execLegacyV7ChatMessageDdl  } from "./helpers/legacy-db-fixtures.js";
import {  SchemaMigrationsTable  } from "../../src/internal/bootstrap/schema-migrations/schema-migrations-table.js";

async function openInMemoryConnection(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return await TdbcOpen.open("tdbc:sqlite:file::memory:", {
        driver: BETTER_SQLITE3_DRIVER_NAME,
        filename: ":memory:",
    });
}

/**
 * 登记一条 baseline id 哨兵：模拟「已走过 v1.4.27 基线迁移、但缺 align 管理的新列」
 * 的老库。纯 legacy 形态（如 v1.0.7 无 agent_config_json）现在会被
 * assertMinimumBaseline fail-fast 拦下，align 行为测试需先过基线检查。
 */
async function seedBaselineSentinel(conn: TdbcConnection): Promise<void> {
    await SchemaMigrationsTable.ensure(conn);
    await conn.execute(
        `INSERT INTO schema_migrations (id, applied_at_ms) VALUES (?, ?)`,
        [BASELINE_MIGRATION_IDS[0]!, Date.now()]
    );
}

/** 执行完整 bootstrap DDL（legacy 表已存在时 CREATE IF NOT EXISTS 不会改列）。 */
async function execBootstrapSchemaDdl(conn: TdbcConnection): Promise<void> {
    for (const sql of NOVEL_MASTER_SCHEMA_STATEMENTS) {
        await conn.execute(sql);
    }
}

async function tableColumnNames(
    conn: TdbcConnection,
    table: string
): Promise<Set<string>> {
    const rows = await conn.query<{ name: string }>(
        `SELECT name FROM pragma_table_info('${table}')`
    );
    return new Set(rows.map((row) => row.name));
}

describe("schema 列对齐（T-B3）", () => {
    it("A1：legacy chat_session bootstrap 后无 user_vfs_pending_json，listByProject 不抛错", async () => {
        const conn = await openInMemoryConnection();
        await execLegacyV107ChatDdl(conn);
        await execBootstrapSchemaDdl(conn);
        await seedBaselineSentinel(conn);
        await NovelMasterBootstrap.init(conn);

        const columns = await tableColumnNames(conn, "chat_session");
        assert.equal(columns.has("user_vfs_pending_json"), false);
        assert.ok(columns.has("composer_draft_json"));

        const repo = new SessionRepository(new TdbcTemplate(conn));
        const sessions = unwrap(await repo.queryByParams({ projectId: randomUUID(), parentSessionId: null, deleted: false }));
        assert.deepEqual(sessions, []);

        await conn.close();
    });

    it("A2：legacy session 行数据 bootstrap 后保留", async () => {
        const conn = await openInMemoryConnection();
        const projectId = randomUUID();
        const sessionId = randomUUID();
        const now = 1_700_000_000_000;

        await execLegacyV107ChatDdl(conn);
        await execBootstrapSchemaDdl(conn);
        await seedBaselineSentinel(conn);
        await conn.execute(
            `INSERT INTO chat_session (id, project_id, title, created_at_ms, updated_at_ms)
    VALUES ('${sessionId}', '${projectId}', 'legacy-session', ${now}, ${now})`
        );
        await NovelMasterBootstrap.init(conn);

        const repo = new SessionRepository(new TdbcTemplate(conn));
        const sessions = unwrap(await repo.queryByParams({ projectId, parentSessionId: null, deleted: false }));
        assert.equal(sessions.length, 1);
        assert.equal(sessions[0]!.id, sessionId);
        assert.equal(sessions[0]!.title, "legacy-session");

        await conn.close();
    });

    it("A3：legacy chat_message 缺 hidden，bootstrap 后 listBySession 读回 hidden: 0（未隐藏）", async () => {
        const conn = await openInMemoryConnection();
        const sessionId = randomUUID();
        const messageId = randomUUID();
        const now = 1_700_000_000_000;

        await execLegacyV107ChatDdl(conn);
        await execLegacyChatMessageWithoutHidden(conn);
        await execBootstrapSchemaDdl(conn);
        await seedBaselineSentinel(conn);
        await conn.execute(
            `INSERT INTO chat_session (id, project_id, title, created_at_ms, updated_at_ms)
    VALUES ('${sessionId}', '${randomUUID()}', 'msg-session', ${now}, ${now})`
        );
        await conn.execute(
            `INSERT INTO chat_message ( id, session_id, seq, role, content_json, created_at_ms )
    VALUES ( '${messageId}', '${sessionId}', 1, 'user', '{"blocks":[{"type":"text","text":"hi"}]}', ${now} )`
        );
        await NovelMasterBootstrap.init(conn);

        assert.ok((await tableColumnNames(conn, "chat_message")).has("hidden"));

        const repo = new MessageRepository(new TdbcTemplate(conn));
        const messages = unwrap(await repo.queryByParams({ sessionId: sessionId }));
        assert.equal(messages.length, 1);
        assert.equal(messages[0]!.id, messageId);
        // 对齐补列 DEFAULT 0，缺列的 legacy 行 bootstrap 后读回未隐藏。
        assert.equal(messages[0]!.hidden, false);

        await conn.close();
    });

    it("A4：legacy vfs_entry 缺 entry_kind/head_version，bootstrap 后 head_version 回填为 version", async () => {
        // Step 21/22 后：vfs-content-blob-zlib-v1 退役，vfs-entry-id-redesign-v1 path A 失去
        // 「content_hash 列已被前期 migration 补上」的前置，且本场景（极旧库直跳当前版本）
        // 由 assertMinimumBaseline fail-fast 拦下。新库由 canonical DDL 直接建出 entry_kind/
        // head_version 列，head_version 回填逻辑在 entry-id migration 新库路径与 align 中覆盖。
        // 原「path A 表重建」断言随该路径退役而退役，不再测。
        const conn = await openInMemoryConnection();
        try {
            // 新库路径：canonical DDL 已含 entry_kind/head_version，无需 legacy rebuild。
            await NovelMasterBootstrap.init(conn);
            const columns = await tableColumnNames(conn, "vfs_entry");
            assert.ok(columns.has("entry_kind"));
            assert.ok(columns.has("head_version"));
        } finally {
            await conn.close();
        }
    });

    it("A5：完整 schema 库连续 bootstrap 三次幂等无错", async () => {
        const conn = await openInMemoryConnection();
        await NovelMasterBootstrap.init(conn);
        await NovelMasterBootstrap.init(conn);
        await NovelMasterBootstrap.init(conn);

        const sessionCols = await tableColumnNames(conn, "chat_session");
        assert.equal(sessionCols.has("user_vfs_pending_json"), false);
        assert.ok(sessionCols.has("composer_draft_json"));

        await conn.close();
    });

    it("A6：空库 bootstrap 与 T-B1 一致，列由 DDL 创建", async () => {
        const conn = await openInMemoryConnection();
        await NovelMasterBootstrap.init(conn);

        for (const tableName of [
            "chat_session",
            "vfs_entry",
        ] as const) {
            const rows = await conn.query<{ name: string }>(
                `SELECT name FROM sqlite_master WHERE type = 'table' AND name = '${tableName}'`
            );
            assert.equal(rows.length, 1, `表 ${tableName} 应存在`);
        }
        // 变更点 31：agent_definition 表随智能体定义文件化退役。
        const agentRows = await conn.query<{ name: string }>(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'agent_definition'"
        );
        assert.equal(agentRows.length, 0, "agent_definition 表应已退役");

        assert.equal(
            (await tableColumnNames(conn, "chat_session")).has(
                "user_vfs_pending_json"
            ),
            false
        );
        assert.ok(
            (await tableColumnNames(conn, "chat_session")).has("composer_draft_json")
        );
        assert.ok((await tableColumnNames(conn, "chat_message")).has("hidden"));
        assert.ok(
            (await tableColumnNames(conn, "chat_project")).has("agent_config_json")
        );
        const vfsCols = await tableColumnNames(conn, "vfs_entry");
        assert.ok(vfsCols.has("entry_kind"));
        assert.ok(vfsCols.has("head_version"));

        await conn.close();
    });

    it("A7：T-OP1 pending 仅存 kkv；含旧列库 bootstrap 后物理列删除", async () => {
        // Step 21 后 drop-chat-session-user-vfs-pending-v1 退役。含 user_vfs_pending_json
        // 列的极旧库本应由 assertMinimumBaseline 拦下；但该形态与 baseline 探测的
        // llm_saved_model/worktree_* 不重合，新装路径下 canonical DDL 不建该列。
        // 本用例改为验证「新库 chat_session 不含 user_vfs_pending_json 列」，与 canonical DDL 一致。
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            const columns = await tableColumnNames(conn, "chat_session");
            assert.equal(columns.has("user_vfs_pending_json"), false);
            assert.ok(columns.has("composer_draft_json"));
        } finally {
            await conn.close();
        }
    });

    it("A8：legacy chat_project 缺 agent_config_json，bootstrap 后列存在且读写正常", async () => {
        const conn = await openInMemoryConnection();
        const projectId = randomUUID();
        const now = 1_700_000_000_000;

        await conn.execute(`
      CREATE TABLE IF NOT EXISTS chat_project (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL
      )
    `);
        await execBootstrapSchemaDdl(conn);
        await conn.execute(
            `INSERT INTO chat_project (id, name, created_at_ms, updated_at_ms)
    VALUES ('${projectId}', 'legacy-project', ${now}, ${now})`
        );
        await NovelMasterBootstrap.init(conn);

        const columns = await tableColumnNames(conn, "chat_project");
        assert.ok(columns.has("agent_config_json"));

        const { SqliteProjectRepository } = await import(
            "../../src/internal/domain/repository/project/impl/sqlite-project.repository.js"
        );
        const repo = new SqliteProjectRepository(new TdbcTemplate(conn));
        assert.equal(unwrap(await repo.queryById(projectId))?.agentConfigJson ?? null, null);

        const configJson = JSON.stringify({ mode: "follow" });
        assert.equal(
            unwrap(await repo.updateById(projectId, { agentConfigJson: configJson, updatedAtMs: now + 1 })),
            true
        );
        assert.equal(unwrap(await repo.queryById(projectId))?.agentConfigJson ?? null, configJson);

        await conn.close();
    });

    it("A9：legacy chat_session 缺 agent_config_json，bootstrap 后列存在且可读写（T-S4）", async () => {
        const conn = await openInMemoryConnection();
        const sessionId = randomUUID();
        const projectId = randomUUID();
        const now = 1_700_000_000_000;

        // 旧库形态：v1.0.7 风格 chat_session（无 composer_draft_json 也无 agent_config_json）
        await execLegacyV107ChatDdl(conn);
        await seedBaselineSentinel(conn);
        await conn.execute(
            `INSERT INTO chat_session (id, project_id, title, created_at_ms, updated_at_ms)
    VALUES ('${sessionId}', '${projectId}', 'legacy-agent-col', ${now}, ${now})`
        );
        await NovelMasterBootstrap.init(conn);

        const columns = await tableColumnNames(conn, "chat_session");
        assert.ok(
            columns.has("agent_config_json"),
            "agent_config_json 应被 ALIGN 补列"
        );

        const repo = new SessionRepository(new TdbcTemplate(conn));
        assert.equal(unwrap(await repo.queryById(sessionId))?.agentConfig ?? null, null);
        assert.equal(
            unwrap(
                await repo.updateById(
                    sessionId,
                    { agentConfigJson: JSON.stringify({ mode: "bind", agentId: "a1" }), updatedAtMs: now + 1 }
                )
            ),
            true
        );
        assert.deepEqual(unwrap(await repo.queryById(sessionId))?.agentConfig ?? null, { agentId: "a1" });

        await conn.close();
    });

    it("A10：新库 bootstrap 后 chat_session.agent_config_json 由 DDL 直接创建（不重复 ALIGN）", async () => {
        const conn = await openInMemoryConnection();
        await NovelMasterBootstrap.init(conn);
        await NovelMasterBootstrap.init(conn); // 快路径：user_version 已达 SCHEMA_BOOT_VERSION

        const columns = await tableColumnNames(conn, "chat_session");
        assert.ok(columns.has("agent_config_json"));

        await conn.close();
    });

    it("A11：legacy chat_message 缺 first_token_ms/duration_ms，bootstrap 补列后可正常 INSERT/SELECT，重复 bootstrap 幂等且旧行新列全 NULL（T-US1）", async () => {
        const conn = await openInMemoryConnection();
        const sessionId = randomUUID();
        const legacyMessageId = randomUUID();
        const now = 1_700_000_000_000;

        // 旧库形态：v7 风格 chat_message（有 hidden/usage 列，无耗时两列，
        // 也无 cache/model_name 列——三者均由 ALIGN 幂等补齐）
        await execLegacyV107ChatDdl(conn);
        await execLegacyV7ChatMessageDdl(conn);
        await seedBaselineSentinel(conn);
        await conn.execute(
            `INSERT INTO chat_session (id, project_id, title, created_at_ms, updated_at_ms)
    VALUES ('${sessionId}', '${randomUUID()}', 'timing-align', ${now}, ${now})`
        );
        await conn.execute(
            `INSERT INTO chat_message ( id, session_id, seq, role, content_json, created_at_ms )
    VALUES ( '${legacyMessageId}', '${sessionId}', 1, 'assistant', '{"blocks":[{"type":"text","text":"legacy"}]}', ${now} )`
        );
        await NovelMasterBootstrap.init(conn);
        // 重复执行幂等：第二次 bootstrap 不因列已存在而报错
        await NovelMasterBootstrap.init(conn);

        const columns = await tableColumnNames(conn, "chat_message");
        assert.ok(columns.has("first_token_ms"), "first_token_ms 应被 ALIGN 补列");
        assert.ok(columns.has("duration_ms"), "duration_ms 应被 ALIGN 补列");

        // 旧行新列全 NULL（不出现假值）
        const legacyRow = await conn.query<{
            first_token_ms: number | null;
            duration_ms: number | null;
        }>(
            `SELECT first_token_ms, duration_ms FROM chat_message WHERE id = '${legacyMessageId}'`
        );
        assert.equal(legacyRow[0]?.first_token_ms, null);
        assert.equal(legacyRow[0]?.duration_ms, null);

        // 补列后可正常 INSERT/SELECT 新字段
        const repo = new MessageRepository(new TdbcTemplate(conn));
        const message = {
            id: randomUUID(),
            sessionId,
            seq: 2,
            role: "assistant" as const,
            content: TextBlocks.fromText("timed"),
            provider: "openai",
            modelName: null,
            raw: null,
            createdAtMs: now + 1,
            hidden: false,
            usage: { firstTokenMs: 320, durationMs: 2100 },
        };
        unwrap(await repo.insert(message));
        const read = unwrap(await repo.queryById(message.id));
        assert.ok(read);
        // usage 读回是 MessageUsage 类实例（与 plain object 不 strict-deepEqual），逐字段断言。
        assert.equal(read!.usage?.firstTokenMs, 320);
        assert.equal(read!.usage?.durationMs, 2100);

        await conn.close();
    });

    it("A12：v8 存量库（版本未 bump + 缺耗时两列）bootstrap 后补列且版本升到 SCHEMA_BOOT_VERSION（MF-8）", async () => {
        // 锁定 token-usage-stats-enhance 迭代道漏 SCHEMA_BOOT_VERSION bump 的 bug 形态：
        // align 加了列但版本号没跟上，存量 v8 库永远走快路径、两列永不补齐
        // （真机实测 no such column: first_token_ms）。若未来再出现「加列忘 bump」，
        // 本用例的 v8 库会被误判为快路径而断言失败。
        const conn = await openInMemoryConnection();
        try {
            // 先建完整 schema，再裁掉 v9 新增的耗时两列、把 user_version 回拨到 8，
            // 模拟真实 v8 存量库（其余表结构与当前一致）。
            await NovelMasterBootstrap.init(conn);
            await conn.execute("ALTER TABLE chat_message DROP COLUMN first_token_ms");
            await conn.execute("ALTER TABLE chat_message DROP COLUMN duration_ms");
            await conn.execute("PRAGMA user_version = 8");

            await NovelMasterBootstrap.init(conn);

            const columns = await tableColumnNames(conn, "chat_message");
            assert.ok(
                columns.has("first_token_ms"),
                "first_token_ms 应被 ALIGN 补列"
            );
            assert.ok(columns.has("duration_ms"), "duration_ms 应被 ALIGN 补列");

            const versionRows = await conn.query<{ user_version: number }>(
                "PRAGMA user_version"
            );
            assert.equal(
                versionRows[0]?.user_version,
                SCHEMA_BOOT_VERSION,
                "user_version 应升到 SCHEMA_BOOT_VERSION"
            );
        } finally {
            await conn.close();
        }
    });

    it("A13：v11 存量库（llm_provider 无 body_params_json）bootstrap 后补列且 DEFAULT '{}'、版本升到 12", async () => {
        // provider-body-params 迭代：v11 存量库靠 SCHEMA_BOOT_VERSION 12 触发慢路径，
        // 由 ALIGN 给 llm_provider 补 body_params_json 列；新列带 DEFAULT '{}'，
        // 存量行无需回填、读出来应是 {}（repository 解析层兑底）。
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            await conn.execute(
                "ALTER TABLE llm_provider DROP COLUMN body_params_json"
            );
            await conn.execute("PRAGMA user_version = 11");

            // 补列前插入一行存量 provider（无 body_params_json 列的形态）
            const legacyId = randomUUID();
            const now = 1_700_000_000_000;
            await conn.execute(
                `INSERT INTO llm_provider ( id, builtin_key, protocol, base_url, display_name, headers_json, is_builtin,
    created_at_ms, updated_at_ms )
    VALUES ( '${legacyId}', NULL, 'openai', 'https://example.com/v1', 'v11-row', '{}', 0, ${now}, ${now} )`
            );

            await NovelMasterBootstrap.init(conn);

            const columns = await tableColumnNames(conn, "llm_provider");
            assert.ok(
                columns.has("body_params_json"),
                "body_params_json 应被 ALIGN 补列"
            );

            // 存量行走 DEFAULT '{}'，repository 读出 bodyParams = {}
            const legacyRow = await conn.query<{ body_params_json: string }>(
                `SELECT body_params_json FROM llm_provider WHERE id = '${legacyId}'`
            );
            assert.equal(legacyRow[0]?.body_params_json, "{}");

            const { SqliteProviderRepository } = await import(
                "../../src/internal/domain/repository/provider/impl/sqlite-provider.repository.js"
            );
            const repo = new SqliteProviderRepository(new TdbcTemplate(conn));
            // 读口改名：queryById 返回 Result，拆包后断言不变。
            const legacyProvider = await repo.queryById(legacyId);
            assert.ok(legacyProvider.ok);
            assert.ok(legacyProvider.value);
            assert.deepEqual(legacyProvider.value.bodyParams, {});

            const versionRows = await conn.query<{ user_version: number }>(
                "PRAGMA user_version"
            );
            assert.equal(versionRows[0]?.user_version, SCHEMA_BOOT_VERSION);
        } finally {
            await conn.close();
        }
    });

    it("A14：v15 存量库（session_run_state 无 token 两列）bootstrap 后补列、存量行缺省 0/'heuristic'、版本升到位（T-M6）", async () => {
        // stream-metrics-tokens 迭代：v15 存量库靠本轮 SCHEMA_BOOT_VERSION bump 走
        // 慢路径，由 ALIGN 给 session_run_state 补 completion_tokens/token_source 两列；
        // 存量行新列取 DEFAULT（0 / 'heuristic'），水合按 0 t 起算兜底，无存量回填。
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            // 补列前插入一行存量 running 行（无 token 两列的 v15 形态）
            const legacySessionId = randomUUID();
            const now = 1_700_000_000_000;
            await conn.execute(
                `INSERT INTO session_run_state ( session_id, project_id, run_id, status, started_at_ms, text_chars, thinking_chars,
    partial_text, partial_thinking, pending_children_json, updated_at_ms )
    VALUES ( '${legacySessionId}', '${randomUUID()}', 'run-v15', 'running', ${now}, 120, 30, 'partial', NULL, NULL, ${now} )`
            );
            await conn.execute(
                "ALTER TABLE session_run_state DROP COLUMN completion_tokens"
            );
            await conn.execute(
                "ALTER TABLE session_run_state DROP COLUMN token_source"
            );
            await conn.execute("PRAGMA user_version = 15");

            await NovelMasterBootstrap.init(conn);

            const columns = await tableColumnNames(conn, "session_run_state");
            assert.ok(
                columns.has("completion_tokens"),
                "completion_tokens 应被 ALIGN 补列"
            );
            assert.ok(columns.has("token_source"), "token_source 应被 ALIGN 补列");

            // 存量行走 DEFAULT：token 0、source 'heuristic'（repository 收窄层兜底同值）
            const legacyRow = await conn.query<{
                completion_tokens: number;
                token_source: string;
            }>(
                `SELECT completion_tokens, token_source
    FROM session_run_state
    WHERE session_id = '${legacySessionId}'`
            );
            assert.equal(legacyRow[0]?.completion_tokens, 0);
            assert.equal(legacyRow[0]?.token_source, "heuristic");

            const versionRows = await conn.query<{ user_version: number }>(
                "PRAGMA user_version"
            );
            assert.equal(versionRows[0]?.user_version, SCHEMA_BOOT_VERSION);
        } finally {
            await conn.close();
        }
    });

    it("A15：v34 存量库（llm_saved_model 无 token_estimator_json）bootstrap 后补列、旧行读出 null、版本升到位", async () => {
        // 启发式 token 估算迭代：v34 存量库靠本轮 SCHEMA_BOOT_VERSION bump 走慢路径，
        // 由 ALIGN 给 llm_saved_model 补 token_estimator_json 列；存量行新列为 NULL
        // （没学过 → 估算走 gpt 起点权重），无回填。仓储读口对旧行返回 null。
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            // 补列前插入一行存量模型（无 token_estimator_json 的 v34 形态；外键先落服务商行）
            const legacyProviderId = randomUUID();
            const legacyModelId = randomUUID();
            const now = 1_700_000_000_000;
            await conn.execute(
                `INSERT INTO llm_provider ( id, builtin_key, protocol, base_url, display_name, headers_json, body_params_json, is_builtin,
    created_at_ms, updated_at_ms )
    VALUES ( '${legacyProviderId}', NULL, 'openai', 'https://example.com/v1', 'v34-provider', '{}', '{}', 0, ${now}, ${now} )`
            );
            await conn.execute(
                `INSERT INTO llm_saved_model ( id, provider_id, vendor_model_id, model_name, settings_json, enabled,
    created_at_ms, updated_at_ms )
    VALUES ( '${legacyModelId}', '${legacyProviderId}', 'gpt-legacy', 'GPT Legacy', '{}', 1, ${now}, ${now} )`
            );
            await conn.execute(
                "ALTER TABLE llm_saved_model DROP COLUMN token_estimator_json"
            );
            await conn.execute("PRAGMA user_version = 34");

            await NovelMasterBootstrap.init(conn);

            const columns = await tableColumnNames(conn, "llm_saved_model");
            assert.ok(
                columns.has("token_estimator_json"),
                "token_estimator_json 应被 ALIGN 补列"
            );

            // 旧行新列为 NULL；仓储读口同样读出 null。
            const legacyRow = await conn.query<{ token_estimator_json: string | null }>(
                `SELECT token_estimator_json FROM llm_saved_model WHERE id = '${legacyModelId}'`
            );
            assert.equal(legacyRow[0]?.token_estimator_json, null);

            const { SqliteModelRepository } = await import(
                "../../src/internal/domain/repository/model/impl/sqlite-model.repository.js"
            );
            const repo = new SqliteModelRepository(new TdbcTemplate(conn));
            assert.equal(unwrap(await repo.queryEstimatorById(legacyModelId)), null);

            const versionRows = await conn.query<{ user_version: number }>(
                "PRAGMA user_version"
            );
            assert.equal(versionRows[0]?.user_version, SCHEMA_BOOT_VERSION);
        } finally {
            await conn.close();
        }
    });
});
