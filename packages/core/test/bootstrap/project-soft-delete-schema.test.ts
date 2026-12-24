/**
 * chat_project.deleted_at_ms 列：新建库由 DDL 直接建出；老库（无该列、user_version 落后一代）
 * bootstrap 后由列对齐补上。启动全跑口径（项目删除方案 §4）：已软删的数据重启后仍在。
 *
 * @module test/bootstrap/project-soft-delete-schema
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NovelMasterBootstrap } from "@novel-master/core"
import { TextBlocks } from "@novel-master/core/model/message";
import { TdbcOpen } from "@novel-master/core/common";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import { SCHEMA_BOOT_VERSION } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import { unwrap } from "../helpers/result-unwrap.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import { CoreContainer } from "../../src/api/registry/core-container.js";
import { SqliteMessageRepository } from "../../src/internal/domain/repository/chat/impl/sqlite-message.repository.js";
import { SqliteProjectRepository } from "../../src/internal/domain/repository/project/impl/sqlite-project.repository.js";
import { SessionRepository } from "../../src/internal/domain/repository/session/impl/session.repository.js";
import { freshCore } from "../helpers/fresh-core.js";

async function openInMemoryConnection(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
}

async function columnType(conn: TdbcConnection, column: string): Promise<string | undefined> {
    const rows = await conn.query<{ name: string; type: string }>(`SELECT name, type FROM pragma_table_info('chat_project')`);
    return rows.find((row) => row.name === column)?.type;
}

describe("chat_project.deleted_at_ms schema 升级", () => {
    it("新建库 bootstrap 后有 deleted_at_ms 列且 list 过滤已标记行", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            assert.equal(await columnType(conn, "deleted_at_ms"), "INTEGER");
            const rows = await conn.query<{ user_version: number }>("PRAGMA user_version");
            assert.equal(rows[0]!.user_version, SCHEMA_BOOT_VERSION);

            const repo = new SqliteProjectRepository(new TdbcTemplate(conn));
            const project = { id: "p-soft", name: "soft", createdAtMs: 1, updatedAtMs: 1 };
            unwrap(await repo.insert(project));
            assert.equal(unwrap(await repo.updateByIds([project.id], { deletedAtMs: 123 }, { deleted: false })), 1);
            assert.equal(unwrap(await repo.queryByParams({ deleted: false })).length, 0);
            assert.equal(unwrap(await repo.queryByParams({ deleted: true })).map((p) => p.id).join(","), project.id);
            assert.equal(unwrap(await repo.count({ ids: [project.id], deleted: false })), 0);
            assert.equal(unwrap(await repo.queryById(project.id, { deleted: false })) === null, true);
            assert.notEqual(unwrap(await repo.queryById(project.id)), null, "findById 不过滤已标记行");
        } finally {
            await conn.close();
        }
    });

    it("老库（无该列、落后一代）bootstrap 后补上该列，存量行保持未标记", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            await conn.execute("INSERT INTO chat_project (id, name, created_at_ms, updated_at_ms) VALUES ('legacy', '旧项目', 1, 1)");
            await conn.execute("ALTER TABLE chat_project DROP COLUMN deleted_at_ms");
            await conn.execute(`PRAGMA user_version = ${SCHEMA_BOOT_VERSION - 1}`);
            assert.equal(await columnType(conn, "deleted_at_ms"), undefined, "前置：老库没有该列");

            await NovelMasterBootstrap.init(conn);

            assert.equal(await columnType(conn, "deleted_at_ms"), "INTEGER");
            const rows = await conn.query<{ deleted_at_ms: number | null }>("SELECT deleted_at_ms FROM chat_project WHERE id = 'legacy'");
            assert.equal(rows[0]!.deleted_at_ms, null);
            assert.equal(unwrap(await new SqliteProjectRepository(new TdbcTemplate(conn)).queryByParams({ deleted: false })).map((p) => p.id).join(","), "legacy");
        } finally {
            await conn.close();
        }
    });

    it("启动全跑之后已软删的数据仍在（项目删除方案 §4：重启不再自动清）", async () => {
        const conn = await openInMemoryConnection();
        try {
            // 先装一代条目再 init（生产组装根同序）：启动维护段经登记表行取连接，任务才真跑。
            freshCore(conn);
            await NovelMasterBootstrap.init(conn);
            // 造一个带数据的项目并整体软删（项目与会话行都标记）。
            await conn.execute("INSERT INTO chat_project (id, name, created_at_ms, updated_at_ms, deleted_at_ms) VALUES ('p-startup', '已删项目', 1, 1, 123)");
            await conn.execute("INSERT INTO chat_session (id, project_id, title, created_at_ms, updated_at_ms, deleted_at_ms) VALUES ('s-startup', 'p-startup', '已删会话', 1, 1, 123)");
            // 启动维护链（不含「清理已软删数据」）：已软删项目 / 会话 / 数据原样保留。
            const template = new TdbcTemplate(conn);
            unwrap(await new SqliteMessageRepository(template).batchInsert([{ id: "m-startup", sessionId: "s-startup", seq: 1, role: "user", content: new TextBlocks("数据还在"), provider: null, modelName: null, providerId: null, raw: null, createdAtMs: 1, hidden: false }]));
            unwrap(await CoreContainer.get("dbMaintenance").runStartupChain());

            assert.notEqual(unwrap(await new SqliteProjectRepository(template).queryById("p-startup")), null, "已软删项目行保留");
            assert.notEqual(unwrap(await new SessionRepository(template).queryById("s-startup")), null, "已软删会话行保留");
            const messages = await conn.query<{ n: number }>("SELECT COUNT(*) AS n FROM chat_message WHERE session_id = 's-startup'");
            assert.equal(Number(messages[0]!.n), 1, "会话数据（消息行）保留");
        } finally {
            await conn.close();
        }
    });
});
