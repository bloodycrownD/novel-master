import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  randomUUID  } from "node:crypto";
import {  describe, it  } from "node:test";
import { NovelMasterBootstrap } from "@novel-master/core"
import { TdbcOpen } from "@novel-master/core/common";
import {  SessionRepository  } from "../../src/internal/domain/repository/session/impl/session.repository.js";
import {  getInternalRow  } from "../helpers/fresh-core.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  ComposerDraftRepository  } from "../../src/internal/domain/repository/chat/impl/composer-draft.repository.js";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import {  execLegacyV107ChatDdl  } from "../bootstrap/helpers/legacy-db-fixtures.js";
import {  SchemaMigrationsTable  } from "../../src/internal/bootstrap/schema-migrations/schema-migrations-table.js";
import {  BASELINE_MIGRATION_IDS  } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

const tableColumnNames = async (conn: TdbcConnection, table: string): Promise<Set<string>> =>
    new Set((await conn.query<{ name: string }>(`SELECT name FROM pragma_table_info('${table}')`)).map((row) => row.name));

describe("SessionRepository", () => {
    it("insert → findById / listByProject 读回会话行", async () => {
        const ctx = getNovelMasterTestContext();
        const repo = new SessionRepository(new TdbcTemplate(ctx.conn));
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "session-crud" }));

        const loaded = unwrap(await repo.queryById(session.id));
        assert.ok(loaded);
        assert.equal(loaded.id, session.id);
        assert.equal(loaded.title, "session-crud");
        assert.equal(loaded.projectId, project.id);

        const listed = unwrap(await repo.queryByParams({ projectId: project.id, parentSessionId: null, deleted: false }));
        assert.equal(listed.some((s) => s.id === session.id), true);
    });

    it("update 改标题并连带写 updated_at_ms", async () => {
        const ctx = getNovelMasterTestContext();
        const repo = new SessionRepository(new TdbcTemplate(ctx.conn));
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "before" }));
        const now = Date.now();

        assert.equal(unwrap(await repo.updateById(session.id, { title: "after", updatedAtMs: now })), true);
        const loaded = unwrap(await repo.queryById(session.id));
        assert.ok(loaded);
        assert.equal(loaded.title, "after");
        assert.equal(loaded.updatedAtMs, now);
    });

    it("T-CD6：composer 草稿随 session kkv 持久化，会话行上不再有 composerDraftJson", async () => {
        const ctx = getNovelMasterTestContext();
        const repo = new SessionRepository(new TdbcTemplate(ctx.conn));
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "draft-lf1" }));

        // 列已退役：会话行模型上没有 composerDraftJson 字段可写
        assert.equal("composerDraftJson" in (unwrap(await repo.queryById(session.id)) ?? {}), false);
        assert.equal((await tableColumnNames(ctx.conn, "chat_session")).has("composer_draft_json"), false);

        const draftRepo = new ComposerDraftRepository(new TdbcTemplate(ctx.conn));
        const draft = {
            text: "重启后仍在",
            attachments: [
                {
                    name: "/chapter.md",
                    source: "attach" as const,
                    type: "text" as const,
                    content: null,
                    path: "/chapter.md",
                },
            ],
            annotates: [],
        };
        unwrap(await draftRepo.save(session.id, draft));
        assert.deepEqual(unwrap(await draftRepo.query(session.id)), draft);

        // 模拟「重启」：新 repo 实例读同一连接
        const again = unwrap(await new ComposerDraftRepository(new TdbcTemplate(ctx.conn)).query(session.id));
        assert.deepEqual(again, draft);
    });

    it("T-CD6：clearSession（会话物理删除口径）连 composer 草稿一起清；file_cache 同清", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "draft-lf1-clear" }));

        const draftRepo = new ComposerDraftRepository(new TdbcTemplate(ctx.conn));
        unwrap(await draftRepo.save(session.id, { text: "整表清会带走草稿", attachments: [], annotates: [] }));
        unwrap(await ctx.sessionKkv.set(session.id, "file_cache", "full:/stale.md", JSON.stringify({ body: "x", mtimeMs: 1 })));

        unwrap(await getInternalRow("sessionKkvRepository").clearSession(session.id));

        assert.equal(unwrap(await draftRepo.query(session.id)), null, "composer 草稿随 clearSession 整表清掉");
        assert.equal(
            unwrap(await ctx.sessionKkv.get(
                session.id,
                "file_cache",
                "full:/stale.md",
            )),
            null,
        );

        // 对比口径：手动重置常驻工作区只清 file_cache（clearFileCache），composer 草稿保留——
        // 由 file-cache.repository.test.ts 的 clear 半径用例钉住。
    });
});

describe("SessionRepository legacy 库 bootstrap", () => {
    it("v1.0.7 风格缺列库 bootstrap 后无 user_vfs_pending_json 且可读会话", async () => {
        BetterSqlite3Register.register();
        const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", {
            driver: BETTER_SQLITE3_DRIVER_NAME,
            filename: ":memory:",
        });
        const sessionId = randomUUID();
        const projectId = randomUUID();
        const now = Date.now();

        await execLegacyV107ChatDdl(conn);
        // v1.0.7 形态已是 baseline 之前的老库，登记哨兵模拟「已过 v1.4.27 基线」
        // 后再验证 align 补列与仓储读写。
        await SchemaMigrationsTable.ensure(conn);
        await conn.execute(
            `INSERT INTO schema_migrations (id, applied_at_ms) VALUES (?, ?)`,
            [BASELINE_MIGRATION_IDS[0]!, Date.now()],
        );
        await conn.execute(
            `INSERT INTO chat_session (id, project_id, title, created_at_ms, updated_at_ms)
    VALUES ('${sessionId}', '${projectId}', 'legacy-bootstrap', ${now}, ${now})`,
        );
        await NovelMasterBootstrap.init(conn);

        const columns = await conn.query<{ name: string }>(
            `SELECT name FROM pragma_table_info('chat_session')`,
        );
        assert.equal(
            columns.some((c) => c.name === "user_vfs_pending_json"),
            false,
        );

        const repo = new SessionRepository(new TdbcTemplate(conn));
        const sessions = unwrap(await repo.queryByParams({ projectId, parentSessionId: null, deleted: false }));
        assert.equal(sessions.length, 1);
        assert.equal(sessions[0]!.id, sessionId);
        assert.equal(sessions[0]!.title, "legacy-bootstrap");

        await conn.close();
    });

    it("CD-4: 含非法附件的草稿经读-改-写往返后正文不丢", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "draft-cd4" }));
        const draftRepo = new ComposerDraftRepository(new TdbcTemplate(ctx.conn));

        // 直接写原始 kkv 行（绕过严格写侧），模拟历史存量行里今天不合法的附件形态
        const poisoned = JSON.stringify({
            text: "我写了一半的正文",
            attachments: [
                {
                    name: "/bad.md",
                    source: "attach",
                    type: "text",
                    content: null,
                    path: "/bad.md",
                    extra: 1,
                },
            ],
            annotates: [],
        });
        await new TdbcTemplate(ctx.conn).execute(
            "INSERT INTO session_kkv_entry (session_id, domain, key, value) VALUES (#{sessionId}, 'composer', 'draft', #{value})",
            { sessionId: session.id, value: poisoned },
        );

        // 读 → 解析 → 序列化 往返（两端水合 + 后续持久化都走这条路）
        const readBack = unwrap(await draftRepo.query(session.id));
        assert.equal(readBack.text, "我写了一半的正文", "读侧不应因坏附件丢正文");

        unwrap(await draftRepo.save(session.id, readBack));
        const again = unwrap(await draftRepo.query(session.id));
        assert.equal(again.text, "我写了一半的正文", "写回后正文仍在");
        assert.equal(again.attachments.length, 0, "坏附件在写回时被净化掉");
    });
});
