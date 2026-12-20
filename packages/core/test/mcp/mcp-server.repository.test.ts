/**
 * `mcp_server` 仓储测试：增删改查、JSON 列拆合、secret_ref 清空与备份三件。
 *
 * @module test/mcp/mcp-server.repository.test
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import { AppErrorOps } from "../../src/api/common/errors/app-error.js";
import { McpServer } from "../../src/api/model/mcp/mcp-server.js";
import { McpServerRepository } from "../../src/internal/domain/repository/mcp/impl/mcp-server.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import { MCP_SCHEMA_STATEMENTS } from "../../src/internal/generated/schema/schema.generated.js";
import { unwrap, unwrapErr } from "../helpers/result-unwrap.js";

async function openRepo(): Promise<{ readonly conn: TdbcConnection; readonly repo: McpServerRepository }> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    for (const sql of MCP_SCHEMA_STATEMENTS) {
        await conn.execute(sql);
    }
    return { conn, repo: new McpServerRepository(new TdbcTemplate(conn)) };
}

/** 已有的一行 fixture：默认 http + none，时间戳可区分排序。 */
function server(id: string, createdAtMs = 1_000, overrides?: { enabled?: boolean; authType?: "none" | "bearer" | "oauth"; secretRef?: string | null; tools?: Readonly<Record<string, { readonly status: "enabled" | "disabled" }>> }): McpServer {
    return new McpServer(id, `${id} description`, overrides?.enabled ?? true, "http", `https://${id}.example.com/mcp`, overrides?.authType ?? "none", overrides?.secretRef ?? null, { timeoutMs: 120000 }, overrides?.tools ?? {}, createdAtMs, createdAtMs);
}

describe("McpServerRepository", () => {
    it("insert → queryById 往返：JSON 列拆成 settings / tools，缺失列回 null", async () => {
        const { conn, repo } = await openRepo();
        try {
            const tools = { read: { status: "enabled" as const }, write: { status: "disabled" as const } };
            const serverRow = new McpServer("zhiyu", "智语", true, "sse", "https://zhiyu.example.com/mcp", "bearer", "mcp/zhiyu/bearer", { timeoutMs: 45000 }, tools, 111, 222);
            unwrap(await repo.insert(serverRow));
            assert.deepEqual(unwrap(await repo.queryById({ id: "zhiyu" })), serverRow);
            assert.equal(unwrap(await repo.queryById({ id: "missing" })), null);
        } finally {
            await conn.close();
        }
    });

    it("queryByParams：可选 id / ids / enabled 条件，按 created_at_ms 排序，空 ids 返回空集合", async () => {
        const { conn, repo } = await openRepo();
        try {
            unwrap(await repo.insert(server("late", 300)));
            unwrap(await repo.insert(server("disabled", 100, { enabled: false })));
            unwrap(await repo.insert(server("middle", 200)));
            assert.deepEqual(unwrap(await repo.queryByParams({})).map((row) => row.id), ["disabled", "middle", "late"]);
            assert.deepEqual(unwrap(await repo.queryByParams({ enabled: true })).map((row) => row.id), ["middle", "late"]);
            assert.deepEqual(unwrap(await repo.queryByParams({ id: "middle" })).map((row) => row.id), ["middle"]);
            assert.deepEqual(unwrap(await repo.queryByParams({ ids: ["late", "disabled"] })).map((row) => row.id), ["disabled", "late"]);
            assert.deepEqual(unwrap(await repo.queryByParams({ ids: [] })), []);
        } finally {
            await conn.close();
        }
    });

    it("insert 主键冲突翻译为 INFRA_VALIDATION_FAILED；其余 SQL 失败翻译为 INFRA_UNEXPECTED_ERROR", async () => {
        const { conn, repo } = await openRepo();
        try {
            unwrap(await repo.insert(server("zhiyu")));
            const duplicated = unwrapErr(await repo.insert(server("zhiyu")));
            assert.ok(AppErrorOps.is(duplicated, "INFRA_VALIDATION_FAILED"));
            assert.equal(duplicated.message, "MCP ID 已存在: zhiyu");
            assert.equal(unwrap(await repo.queryById({ id: "zhiyu" }))?.description, "zhiyu description", "撞名不覆盖已有行");

            await conn.execute("CREATE TRIGGER fail_mcp_insert BEFORE INSERT ON mcp_server WHEN NEW.id = 'boom' BEGIN SELECT RAISE(ABORT, 'inject-insert'); END;");
            const failure = unwrapErr(await repo.insert(server("boom")));
            assert.ok(AppErrorOps.is(failure, "INFRA_UNEXPECTED_ERROR"));
            assert.ok(failure.message.includes("inject-insert"));
        } finally {
            await conn.close();
        }
    });

    it("updateByParams：只改传了的列；authType 与 secretRef 一起写，secretRef=null 能清空", async () => {
        const { conn, repo } = await openRepo();
        try {
            unwrap(await repo.insert(server("zhiyu", 100, { authType: "bearer", secretRef: "mcp/zhiyu/bearer" })));
            const changed = unwrap(await repo.updateByParams({ id: "zhiyu", description: "改过", settings: { timeoutMs: 5000 }, tools: { write: { status: "disabled" } }, updatedAtMs: 500 }));
            assert.equal(changed, 1);
            const afterFirst = unwrap(await repo.queryById({ id: "zhiyu" }));
            assert.equal(afterFirst?.description, "改过");
            assert.equal(afterFirst?.enabled, true);
            assert.equal(afterFirst?.url, "https://zhiyu.example.com/mcp");
            assert.equal(afterFirst?.authType, "bearer");
            assert.equal(afterFirst?.secretRef, "mcp/zhiyu/bearer");
            assert.deepEqual(afterFirst?.settings, { timeoutMs: 5000 });
            assert.deepEqual(afterFirst?.tools, { write: { status: "disabled" } });
            assert.equal(afterFirst?.updatedAtMs, 500);

            const cleared = unwrap(await repo.updateByParams({ id: "zhiyu", authType: "none", secretRef: null, updatedAtMs: 600 }));
            assert.equal(cleared, 1);
            const afterClear = unwrap(await repo.queryById({ id: "zhiyu" }));
            assert.equal(afterClear?.authType, "none");
            assert.equal(afterClear?.secretRef, null);
            assert.equal(afterClear?.description, "改过", "没传的列保持不变");
            assert.deepEqual(afterClear?.tools, { write: { status: "disabled" } });
            assert.equal(unwrap(await repo.updateByParams({ id: "missing", description: "x" })), 0);

            await conn.execute("CREATE TRIGGER fail_update BEFORE UPDATE ON mcp_server BEGIN SELECT RAISE(ABORT, 'inject-update'); END;");
            const failed = unwrapErr(await repo.updateByParams({ id: "zhiyu", description: "不应落库" }));
            assert.ok(AppErrorOps.is(failed, "INFRA_UNEXPECTED_ERROR"));
            assert.ok(failed.message.includes("inject-update"));
        } finally {
            await conn.close();
        }
    });

    it("deleteByParams：按 id 或 ids 删；全空返回 INFRA_VALIDATION_FAILED", async () => {
        const { conn, repo } = await openRepo();
        try {
            unwrap(await repo.insert(server("a")));
            unwrap(await repo.insert(server("b")));
            unwrap(await repo.insert(server("c")));
            assert.equal(unwrap(await repo.deleteByParams({ id: "a" })), 1);
            assert.equal(unwrap(await repo.deleteByParams({ ids: ["b", "c"] })), 2);
            assert.deepEqual(unwrap(await repo.queryByParams({})), []);
            const error = unwrapErr(await repo.deleteByParams({}));
            assert.ok(AppErrorOps.is(error, "INFRA_VALIDATION_FAILED"));
            assert.equal(unwrap(await repo.deleteByParams({ ids: [] })), 0);
            assert.equal(unwrap(await repo.deleteByParams({ ids: ["b", "c"] })), 0);
        } finally {
            await conn.close();
        }
    });

    it("备份三件：dumpBackupRows / scrubBackupRows / restoreBackupRows 往返，未知列丢弃", async () => {
        const { conn, repo } = await openRepo();
        try {
            unwrap(await repo.insert(server("zhiyu", 100, { authType: "bearer", secretRef: "mcp/zhiyu/bearer", tools: { write: { status: "disabled" } } })));
            const dumped = unwrap(await repo.dumpBackupRows());
            assert.equal(dumped.length, 1);
            assert.equal(dumped[0]!.id, "zhiyu");
            assert.equal(dumped[0]!.secret_ref, "mcp/zhiyu/bearer");
            assert.equal(dumped[0]!.tools_json, '{"write":{"status":"disabled"}}');

            unwrap(await repo.scrubBackupRows());
            assert.deepEqual(unwrap(await repo.queryByParams({})), []);

            const rowWithUnknownColumn = { ...dumped[0]!, future_column: "unknown" };
            unwrap(await repo.restoreBackupRows([rowWithUnknownColumn]));
            const restored = unwrap(await repo.queryById({ id: "zhiyu" }));
            assert.equal(restored?.description, "zhiyu description");
            assert.equal(restored?.authType, "bearer");
            assert.equal(restored?.secretRef, "mcp/zhiyu/bearer");
            assert.deepEqual(restored?.tools, { write: { status: "disabled" } });
        } finally {
            await conn.close();
        }
    });
});
