import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  randomUUID  } from "node:crypto";
import {  describe, it  } from "node:test";
import { NovelMasterBootstrap } from "@novel-master/core"
import { TdbcOpen } from "@novel-master/core/common";
import {  SessionRepository  } from "../../src/internal/domain/repository/session/impl/session.repository.js";
import {  ComposerDraftSchema  } from "../../src/api/model/chat/composer-draft.schema.js";
import {  getInternalRow  } from "../helpers/fresh-core.js";
import { SqliteSessionKkvRepository } from "../../src/internal/domain/repository/session-kkv/impl/sqlite-session-kkv.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_USER_VFS_PENDING, USER_VFS_PENDING_QUEUE_KEY  } from "../../src/api/model/session-kkv/session-kkv-domains.js";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import {  execLegacyV107ChatDdl  } from "../bootstrap/helpers/legacy-db-fixtures.js";
import {  SchemaMigrationsTable  } from "../../src/internal/bootstrap/schema-migrations/schema-migrations-table.js";
import {  BASELINE_MIGRATION_IDS  } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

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

    it("T-LF1：写 composer_draft_json → 读回 text+attach", async () => {
        const ctx = getNovelMasterTestContext();
        const repo = new SessionRepository(new TdbcTemplate(ctx.conn));
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "draft-lf1" }));

        assert.equal((unwrap(await repo.queryById(session.id))?.composerDraftJson ?? null), null);

        const draft = {
            text: "杀进程应仍在",
            attachments: [
                {
                    name: "/chapter.md",
                    source: "attach" as const,
                    type: "text" as const,
                    content: null,
                    path: "/chapter.md",
                },
            ],
        };
        const draftJson = ComposerDraftSchema.serializeJson(draft);
        assert.ok(draftJson != null);
        unwrap(await repo.updateById(session.id, { composerDraftJson: draftJson }));

        const raw = (unwrap(await repo.queryById(session.id))?.composerDraftJson ?? null);
        assert.equal(raw, draftJson);
        assert.deepEqual(ComposerDraftSchema.parseJson(raw), draft);

        // 模拟「重启」：新 repo 实例读同一连接
        const repoAfterRestart = new SessionRepository(new TdbcTemplate(ctx.conn));
        const again = unwrap(await repoAfterRestart.queryById(session.id))?.composerDraftJson ?? null;
        assert.deepEqual(ComposerDraftSchema.parseJson(again), draft);
    });

    it("T-LF1：clearSession（手动重置/删会话口径）后 composer_draft 仍保留；状态投影空", async () => {
        const ctx = getNovelMasterTestContext();
        const repo = new SessionRepository(new TdbcTemplate(ctx.conn));
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "draft-lf1-clear" }));

        const draft = {
            text: "置位后正文仍在",
            attachments: [
                {
                    name: "/keep.md",
                    source: "attach" as const,
                    type: "text" as const,
                    content: null,
                    path: "/keep.md",
                },
            ],
        };
        unwrap(await repo.updateById(session.id, { composerDraftJson: ComposerDraftSchema.serializeJson(draft) }));

        unwrap(await ctx.sessionKkv.set(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/stale.md", JSON.stringify({ body: "x", mtimeMs: 1 })));
        unwrap(await ctx.sessionKkv.set(session.id, SESSION_KKV_DOMAIN_USER_VFS_PENDING, USER_VFS_PENDING_QUEUE_KEY, "[]"));

        unwrap(await getInternalRow("repositoryManager").get(SqliteSessionKkvRepository).clearSession(session.id));

        assert.deepEqual(
            ComposerDraftSchema.parseJson((unwrap(await repo.queryById(session.id))?.composerDraftJson ?? null)),
            draft,
        );
        assert.equal(
            unwrap(await ctx.sessionKkv.get(
                session.id,
                SESSION_KKV_DOMAIN_FILE_CACHE,
                "full:/stale.md",
            )),
            null,
        );
        assert.equal(
            unwrap(await ctx.sessionKkv.get(
                session.id,
                SESSION_KKV_DOMAIN_USER_VFS_PENDING,
                USER_VFS_PENDING_QUEUE_KEY,
            )),
            null,
        );

        // user ops 投影链已拆除：clearSession 后无批注草稿残留即可佐证状态层清空
        assert.equal(getInternalRow("chatAnnotateDraftStore").has(session.id), false);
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
        const repo = new SessionRepository(new TdbcTemplate(ctx.conn));
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "draft-cd4" }));

        // 直接写原始列（绕过严格写侧），模拟历史存量行里今天不合法的附件形态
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
        });
        unwrap(await repo.updateById(session.id, { composerDraftJson: poisoned }));

        // 读 → 解析 → 序列化 往返（两端水合 + 后续持久化都走这条路）
        const readBack = ComposerDraftSchema.parseJson(
            (unwrap(await repo.queryById(session.id))?.composerDraftJson ?? null),
        );
        assert.equal(readBack.text, "我写了一半的正文", "读侧不应因坏附件丢正文");

        const rewritten = ComposerDraftSchema.serializeJson(readBack);
        assert.ok(rewritten != null);
        const again = ComposerDraftSchema.parseJson(rewritten);
        assert.equal(again.text, "我写了一半的正文", "写回后正文仍在");
        assert.equal(again.attachments.length, 0, "坏附件在写回时被净化掉");
    });
});
