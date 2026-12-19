/**
 * MCP 管理器与服务测试：行 CRUD、镜像刷新、密钥读写与失败回滚、工具启停、
 * 换编号的三类密钥迁移与事务回滚、OAuth 搬迁降级、迁移旧形态解析由相邻用例覆盖。
 *
 * @module test/mcp/mcp-manager.test
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { AppErrorOps } from "../../src/api/common/errors/app-error.js";
import { McpSecretRefs } from "../../src/api/model/mcp/mcp-secret-refs.js";
import { McpServer, type McpToolStatus } from "../../src/api/model/mcp/mcp-server.js";
import { NovelMasterBootstrap } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import type { DefaultMcpService } from "../../src/api/service/mcp/impl/mcp.service.js";
import type { McpManager } from "../../src/internal/domain/manager/mcp/mcp.manager.js";
import type { McpServerRepository } from "../../src/internal/domain/repository/mcp/impl/mcp-server.repository.js";
import type { SecretManager } from "../../src/internal/domain/manager/secret/secret.manager.js";
import { freshCore, getInternalRow } from "../helpers/fresh-core.js";
import { unwrap, unwrapErr } from "../helpers/result-unwrap.js";

interface Harness {
    readonly conn: TdbcConnection;
    readonly manager: McpManager;
    readonly repository: McpServerRepository;
    readonly secretManager: SecretManager;
    readonly service: DefaultMcpService;
    readonly close: () => Promise<void>;
}

async function openHarness(): Promise<Harness> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    await NovelMasterBootstrap.init(conn);
    const core = freshCore(conn);
    return {
        conn,
        manager: getInternalRow("mcpManager"),
        repository: getInternalRow("mcpServerRepository"),
        secretManager: getInternalRow("secretManager"),
        service: core.get("mcpService"),
        close: () => conn.close(),
    };
}

function server(id: string, overrides: { description?: string; enabled?: boolean; transportType?: "http" | "sse"; url?: string; authType?: "none" | "bearer" | "oauth"; secretRef?: string | null; timeoutMs?: number; tools?: Readonly<Record<string, { readonly status: McpToolStatus }>>; createdAtMs?: number; updatedAtMs?: number } = {}): McpServer {
    return new McpServer(id, overrides.description ?? "", overrides.enabled ?? true, overrides.transportType ?? "http", overrides.url ?? `https://${id}.example.com/mcp`, overrides.authType ?? "none", overrides.secretRef ?? null, { timeoutMs: overrides.timeoutMs ?? 120_000 }, overrides.tools ?? {}, overrides.createdAtMs ?? 100, overrides.updatedAtMs ?? 100);
}

function bearerServer(id: string, overrides: Parameters<typeof server>[1] = {}): McpServer {
    return server(id, { authType: "bearer", secretRef: McpSecretRefs.bearer(id), ...overrides });
}

describe("McpManager", () => {
    it("insert → queryByParams / queryById 往返，写成功刷镜像；reload / prime 重读镜像", async () => {
        const h = await openHarness();
        try {
            const first = server("zhiyu", { description: "智语", timeoutMs: 45_000 });
            const second = server("other", { createdAtMs: 200, updatedAtMs: 200 });
            unwrap(await h.manager.insert(first));
            unwrap(await h.manager.insert(second));
            assert.deepEqual(unwrap(await h.manager.queryById({ id: "zhiyu" })), first);
            assert.deepEqual(unwrap(await h.manager.queryByParams({})).map((row) => row.id), ["zhiyu", "other"]);
            assert.deepEqual(unwrap(await h.manager.queryByParams({ enabled: true })).map((row) => row.id), ["zhiyu", "other"]);
            assert.deepEqual(h.manager.listServersSync().map((row) => row.id), ["zhiyu", "other"], "写成功刷镜像");
            assert.deepEqual(unwrap(await h.manager.reload()).map((row) => row.id), ["zhiyu", "other"]);
            unwrap(await h.repository.deleteByParams({ id: "other" }));
            assert.deepEqual(h.manager.listServersSync().map((row) => row.id), ["zhiyu", "other"], "reload 前镜像仍是上一份");
            await h.manager.prime();
            assert.deepEqual(h.manager.listServersSync().map((row) => row.id), ["zhiyu"], "prime 重读库后镜像跟上");
        } finally {
            await h.close();
        }
    });

    it("insert 撞名拒绝（INFRA_VALIDATION_FAILED）且不覆盖已有行；非法 ID / URL 拒绝", async () => {
        const h = await openHarness();
        try {
            unwrap(await h.manager.insert(server("a", { description: "原值" })));
            const duplicated = unwrapErr(await h.manager.insert(server("a", { description: "覆盖" })));
            assert.ok(AppErrorOps.is(duplicated, "INFRA_VALIDATION_FAILED"));
            assert.equal(duplicated.message, "MCP ID 已存在: a");
            assert.equal(unwrap(await h.manager.queryById({ id: "a" }))?.description, "原值");

            const badId = unwrapErr(await h.manager.insert(server("a-b")));
            assert.ok(AppErrorOps.is(badId, "INFRA_VALIDATION_FAILED"));
            assert.equal(badId.message, "ID 只能使用英文字母、数字和下划线");
            const badUrl = unwrapErr(await h.manager.insert(server("ok", { url: "ftp://bad.example/mcp" })));
            assert.ok(AppErrorOps.is(badUrl, "INFRA_VALIDATION_FAILED"));
            assert.equal(badUrl.message, "URL 必须以 http:// 或 https:// 开头");
        } finally {
            await h.close();
        }
    });

    it("insert / updateByParams 行写入不碰 bearer 密钥", async () => {
        const h = await openHarness();
        try {
            const bearerRef = McpSecretRefs.bearer("a");
            unwrap(await h.secretManager.insertByRef(bearerRef, "existing-token"));
            unwrap(await h.manager.insert(bearerServer("a")));
            assert.equal(unwrap(await h.secretManager.queryByRef(bearerRef)), "existing-token", "insert 不改已有密钥");

            const failed = unwrapErr(await h.manager.insert(bearerServer("a", { description: "新值" })));
            assert.ok(AppErrorOps.is(failed, "INFRA_VALIDATION_FAILED"));
            assert.equal(unwrap(await h.secretManager.queryByRef(bearerRef)), "existing-token", "撞名失败也不动密钥");
            assert.equal(unwrap(await h.manager.queryById({ id: "a" }))?.description, "");

            unwrap(await h.manager.insert(bearerServer("b")));
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.bearer("b"))), null, "insert 不写密钥");
            assert.equal(unwrap(await h.manager.hasBearerKey("b")), false);

            unwrap(await h.manager.updateByParams({ id: "a", authType: "none", secretRef: null }));
            assert.equal(unwrap(await h.secretManager.queryByRef(bearerRef)), "existing-token", "updateByParams 不改已有密钥");
        } finally {
            await h.close();
        }
    });

    it("setBearerKey 覆盖写入；clearBearerKey 清除，清不存在的引用也成功", async () => {
        const h = await openHarness();
        try {
            unwrap(await h.manager.insert(bearerServer("a")));
            unwrap(await h.manager.setBearerKey("a", "first-token"));
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.bearer("a"))), "first-token");
            assert.equal(unwrap(await h.manager.hasBearerKey("a")), true);
            unwrap(await h.manager.setBearerKey("a", "second-token"));
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.bearer("a"))), "second-token", "setBearerKey 覆盖已有值");

            unwrap(await h.manager.clearBearerKey("a"));
            assert.equal(unwrap(await h.manager.hasBearerKey("a")), false);
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.bearer("a"))), null);

            unwrap(await h.manager.clearBearerKey("missing"));
            assert.equal(unwrap(await h.manager.hasBearerKey("missing")), false);
        } finally {
            await h.close();
        }
    });

    it("updateByParams 只改传了的列并刷镜像；落库失败不改行也不碰密钥", async () => {
        const h = await openHarness();
        try {
            const bearerRef = McpSecretRefs.bearer("a");
            unwrap(await h.repository.insert(bearerServer("a")));
            unwrap(await h.secretManager.insertByRef(bearerRef, "old-token"));
            const updated = unwrap(await h.manager.updateByParams({ id: "a", description: "改过", settings: { timeoutMs: 5_000 }, updatedAtMs: 500 }));
            assert.equal(updated, 1);
            const after = unwrap(await h.manager.queryById({ id: "a" }));
            assert.equal(after?.description, "改过");
            assert.equal(after?.url, "https://a.example.com/mcp");
            assert.equal(after?.authType, "bearer");
            assert.equal(after?.secretRef, bearerRef);
            assert.deepEqual(after?.settings, { timeoutMs: 5_000 });
            assert.equal(h.manager.listServersSync().find((row) => row.id === "a")?.description, "改过");
            assert.equal(unwrap(await h.secretManager.queryByRef(bearerRef)), "old-token", "成功改行也不碰密钥");
            assert.equal(unwrap(await h.manager.updateByParams({ id: "missing", description: "x" })), 0);

            await h.conn.execute("CREATE TRIGGER fail_mcp_update BEFORE UPDATE ON mcp_server BEGIN SELECT RAISE(ABORT, 'inject-update'); END;");
            unwrapErr(await h.manager.updateByParams({ id: "a", description: "不应落库" }));
            assert.equal(unwrap(await h.secretManager.queryByRef(bearerRef)), "old-token");
            assert.equal(unwrap(await h.manager.queryById({ id: "a" }))?.description, "改过");
        } finally {
            await h.close();
        }
    });

    it("deleteByParams 删行并清 bearer / headers / oauth 三类密钥；空条件拒绝", async () => {
        const h = await openHarness();
        try {
            unwrap(await h.repository.insert(bearerServer("a")));
            unwrap(await h.secretManager.insertByRef(McpSecretRefs.bearer("a"), "b"));
            unwrap(await h.secretManager.insertByRef(McpSecretRefs.headers("a"), "{}"));
            unwrap(await h.secretManager.insertByRef(McpSecretRefs.oauth("a"), '{"tokens":{}}'));
            assert.equal(unwrap(await h.manager.deleteByParams({ id: "a" })), 1);
            assert.equal(unwrap(await h.manager.queryById({ id: "a" })), null);
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.bearer("a"))), null);
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.headers("a"))), null);
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.oauth("a"))), null);
            assert.deepEqual(h.manager.listServersSync(), []);
            const invalid = unwrapErr(await h.manager.deleteByParams({}));
            assert.ok(AppErrorOps.is(invalid, "INFRA_VALIDATION_FAILED"));
        } finally {
            await h.close();
        }
    });

    it("updateToolStatus 写工具状态（enabled / disabled）并刷镜像；服务器不存在报错", async () => {
        const h = await openHarness();
        try {
            unwrap(await h.repository.insert(server("a")));
            unwrap(await h.manager.updateToolStatus("a", "write", "disabled"));
            assert.deepEqual(unwrap(await h.manager.queryById({ id: "a" }))?.tools, { write: { status: "disabled" } });
            assert.deepEqual(h.manager.listServersSync().find((row) => row.id === "a")?.tools, { write: { status: "disabled" } });
            unwrap(await h.manager.updateToolStatus("a", "write", "enabled"));
            assert.deepEqual(unwrap(await h.manager.queryById({ id: "a" }))?.tools, { write: { status: "enabled" } });
            const missing = unwrapErr(await h.manager.updateToolStatus("missing", "read", "disabled"));
            assert.ok(AppErrorOps.is(missing, "INFRA_VALIDATION_FAILED"));
        } finally {
            await h.close();
        }
    });

    it("renameById 换编号：改主键行、三类密钥迁到新 ref 并清旧引用，保留工具状态与创建时间", async () => {
        const h = await openHarness();
        try {
            const oldTools = { write: { status: "disabled" as const } };
            unwrap(await h.repository.insert(bearerServer("old", { tools: oldTools, createdAtMs: 123 })));
            unwrap(await h.secretManager.insertByRef(McpSecretRefs.bearer("old"), "plain-bearer"));
            unwrap(await h.secretManager.insertByRef(McpSecretRefs.headers("old"), "{}"));
            unwrap(await h.secretManager.insertByRef(McpSecretRefs.oauth("old"), '{"tokens":{}}'));
            const outcome = unwrap(await h.manager.renameById("old", bearerServer("new", { description: "换了" })));
            assert.equal(outcome.oauthMigrated, true);
            assert.equal(unwrap(await h.manager.queryById({ id: "old" })), null);
            const renamed = unwrap(await h.manager.queryById({ id: "new" }));
            assert.equal(renamed?.description, "换了");
            assert.equal(renamed?.secretRef, McpSecretRefs.bearer("new"));
            assert.deepEqual(renamed?.tools, oldTools);
            assert.equal(renamed?.createdAtMs, 123);
            assert.ok((renamed?.updatedAtMs ?? 0) > 0);
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.bearer("new"))), "plain-bearer");
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.headers("new"))), "{}");
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.oauth("new"))), '{"tokens":{}}');
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.bearer("old"))), null);
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.headers("old"))), null);
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.oauth("old"))), null);
            assert.deepEqual(h.manager.listServersSync().map((row) => row.id), ["new"]);
        } finally {
            await h.close();
        }
    });

    it("renameById 换编号沿用迁移的 bearer；同编号只更新行不动密钥", async () => {
        const h = await openHarness();
        try {
            unwrap(await h.repository.insert(bearerServer("old")));
            unwrap(await h.secretManager.insertByRef(McpSecretRefs.bearer("old"), "old-token"));
            unwrap(await h.manager.renameById("old", bearerServer("new")));
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.bearer("new"))), "old-token");
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.bearer("old"))), null);

            const same = unwrap(await h.manager.renameById("new", bearerServer("new", { description: "原地改" })));
            assert.equal(same.oauthMigrated, true);
            assert.equal(unwrap(await h.manager.queryById({ id: "new" }))?.description, "原地改");
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.bearer("new"))), "old-token", "同编号不动密钥");
        } finally {
            await h.close();
        }
    });

    it("renameById 新编号撞已有 server 拒绝；落库失败整体回滚，旧行与旧密钥原样、新 ref 不留半提交", async () => {
        const h = await openHarness();
        try {
            unwrap(await h.repository.insert(bearerServer("old")));
            unwrap(await h.repository.insert(bearerServer("taken")));
            unwrap(await h.secretManager.insertByRef(McpSecretRefs.bearer("old"), "old-token"));
            const clash = unwrapErr(await h.manager.renameById("old", bearerServer("taken")));
            assert.ok(AppErrorOps.is(clash, "INFRA_VALIDATION_FAILED"));
            assert.deepEqual(unwrap(await h.manager.queryByParams({})).map((row) => row.id), ["old", "taken"]);
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.bearer("old"))), "old-token");
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.bearer("taken"))), null);

            await h.conn.execute("CREATE TRIGGER fail_rename_insert BEFORE INSERT ON mcp_server WHEN NEW.id = 'fresh' BEGIN SELECT RAISE(ABORT, 'inject-rename'); END;");
            unwrapErr(await h.manager.renameById("old", bearerServer("fresh")));
            assert.deepEqual(unwrap(await h.manager.queryByParams({})).map((row) => row.id), ["old", "taken"], "配置仍为旧行");
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.bearer("old"))), "old-token");
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.bearer("fresh"))), null, "新 ref 随事务回滚");
        } finally {
            await h.close();
        }
    });

    it("renameById 迁移旧 bearer 失败整体回滚：旧行与旧密钥保留、新 ref 不留半提交密钥", async () => {
        const h = await openHarness();
        try {
            unwrap(await h.repository.insert(bearerServer("old")));
            unwrap(await h.secretManager.insertByRef(McpSecretRefs.bearer("old"), "old-token"));
            await h.conn.execute("CREATE TRIGGER fail_new_bearer BEFORE INSERT ON secret WHEN NEW.ref = 'mcp/new/bearer' BEGIN SELECT RAISE(ABORT, 'bearer-inject'); END;");
            unwrapErr(await h.manager.renameById("old", bearerServer("new")));
            assert.deepEqual(unwrap(await h.manager.queryByParams({})).map((row) => row.id), ["old"]);
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.bearer("old"))), "old-token");
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.bearer("new"))), null);
        } finally {
            await h.close();
        }
    });

    it("renameById OAuth 搬迁失败降级：oauthMigrated=false，换编号照常完成，其余密钥仍迁移", async () => {
        const h = await openHarness();
        try {
            unwrap(await h.repository.insert(server("a", { authType: "oauth" })));
            unwrap(await h.secretManager.insertByRef(McpSecretRefs.bearer("a"), "plain-bearer"));
            unwrap(await h.secretManager.insertByRef(McpSecretRefs.oauth("a"), '{"tokens":{}}'));
            await h.conn.execute("CREATE TRIGGER fail_oauth_copy BEFORE INSERT ON secret WHEN NEW.ref = 'mcp/a2/oauth' BEGIN SELECT RAISE(ABORT, 'oauth-inject'); END;");
            const outcome = unwrap(await h.manager.renameById("a", server("a2", { authType: "oauth" })));
            assert.equal(outcome.oauthMigrated, false);
            assert.deepEqual(unwrap(await h.manager.queryByParams({})).map((row) => row.id), ["a2"]);
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.bearer("a2"))), "plain-bearer");
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.oauth("a"))), null, "旧 OAuth 引用仍被清掉，授权态回落未授权");
        } finally {
            await h.close();
        }
    });

    it("OAuth 授权态与 bearer 密钥读写：oauthStates 只列 oauth server、损坏 JSON 按未授权", async () => {
        const h = await openHarness();
        try {
            unwrap(await h.repository.insert(server("o1", { authType: "oauth" })));
            unwrap(await h.repository.insert(server("o2", { authType: "oauth" })));
            unwrap(await h.repository.insert(server("plain")));
            unwrap(await h.secretManager.insertByRef(McpSecretRefs.oauth("o1"), '{"tokens":{"access_token":"x"}}'));
            unwrap(await h.secretManager.insertByRef(McpSecretRefs.oauth("o2"), "{bad json"));
            assert.deepEqual(unwrap(await h.manager.oauthStates()), [{ serverId: "o1", authorized: true }, { serverId: "o2", authorized: false }]);
            assert.equal(unwrap(await h.manager.authorized("o1")), true);
            assert.equal(unwrap(await h.manager.authorized("o2")), false);
            assert.equal(unwrap(await h.manager.authorized("plain")), false);

            assert.equal(unwrap(await h.manager.hasBearerKey("o1")), false);
            unwrap(await h.manager.setBearerKey("o1", "secret"));
            assert.equal(unwrap(await h.manager.hasBearerKey("o1")), true);
            unwrap(await h.manager.clearBearerKey("o1"));
            assert.equal(unwrap(await h.manager.hasBearerKey("o1")), false);
        } finally {
            await h.close();
        }
    });
});

describe("DefaultMcpService", () => {
    it("服务逐方法转调管理器与运行时面：CRUD、镜像、密钥、OAuth 状态与连接面", async () => {
        const h = await openHarness();
        try {
            const first = server("svc");
            unwrap(await h.service.insert(first));
            assert.deepEqual(unwrap(await h.service.queryById({ id: "svc" })), first);
            assert.equal(unwrap(await h.service.queryByParams({})).length, 1);
            assert.deepEqual(h.service.listServersSync().map((row) => row.id), ["svc"]);
            assert.deepEqual(unwrap(await h.service.reload()).map((row) => row.id), ["svc"]);

            unwrap(await h.service.updateByParams({ id: "svc", description: "服务改" }));
            assert.equal(unwrap(await h.service.queryById({ id: "svc" }))?.description, "服务改");
            unwrap(await h.service.updateToolStatus("svc", "read", "disabled"));
            assert.deepEqual(unwrap(await h.service.queryById({ id: "svc" }))?.tools, { read: { status: "disabled" } });
            unwrap(await h.service.setBearerKey("svc", "key"));
            assert.equal(unwrap(await h.service.hasBearerKey("svc")), true);
            unwrap(await h.service.clearBearerKey("svc"));
            assert.equal(unwrap(await h.service.hasBearerKey("svc")), false);
            assert.deepEqual(unwrap(await h.service.oauthStates()), []);
            assert.equal(h.service.serverTools("svc").length, 0);
            assert.deepEqual(h.service.serverStatuses().map((status) => status.state), ["pending"]);
            unwrap(await h.service.deleteById("svc"));
            assert.equal(unwrap(await h.service.queryById({ id: "svc" })), null);
        } finally {
            await h.close();
        }
    });
});
