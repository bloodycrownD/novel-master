/**
 * MCP 管理器与服务测试：行 CRUD、密钥读写与失败回滚、工具启停、
 * 换编号的三类密钥迁移与事务回滚、OAuth 搬迁降级、迁移旧形态解析由相邻用例覆盖。
 *
 * @module test/mcp/mcp-manager.test
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
// 血缘说明：harness 的行经 freshCore 的 CoreServices（包出口 → dist 编译产物）构造，
// 管理器抛出的 AppError 与返回的 McpServerDto 都是包血缘的类。身份敏感断言
// （AppErrorOps.is 的 instanceof、strict deepEqual 的原型比较）必须用同血缘的类，
// 否则结构全同也会因原型不同而红；结构性导入（McpServer / McpSecretRefs 等）留在 src 侧不受影响。
import { AppErrorOps, TdbcOpen } from "@novel-master/core/common";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { McpSecretRefs } from "../../src/api/model/mcp/mcp-secret-refs.js";
import { McpServer, type McpToolStatus } from "../../src/api/model/mcp/mcp-server.js";
import { McpServerDto } from "@novel-master/core/model/mcp";
import type { OAuthState } from "../../src/api/model/oauth/oauth-state.js";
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

function server(id: string, overrides: { description?: string; enabled?: boolean; transportType?: "http"; url?: string; authType?: "none" | "bearer" | "oauth"; secretRef?: string | null; timeoutMs?: number; oauth?: OAuthState; tools?: Readonly<Record<string, { readonly status: McpToolStatus }>>; createdAtMs?: number; updatedAtMs?: number } = {}): McpServer {
    return new McpServer(id, overrides.description ?? "", overrides.enabled ?? true, overrides.transportType ?? "http", overrides.url ?? `https://${id}.example.com/mcp`, overrides.authType ?? "none", overrides.secretRef ?? null, { timeoutMs: overrides.timeoutMs ?? 120_000, ...(overrides.oauth === undefined ? {} : { oauth: overrides.oauth }) }, overrides.tools ?? {}, overrides.createdAtMs ?? 100, overrides.updatedAtMs ?? 100);
}

function bearerServer(id: string, overrides: Parameters<typeof server>[1] = {}): McpServer {
    return server(id, { authType: "bearer", secretRef: McpSecretRefs.bearer(id), ...overrides });
}

describe("McpManager", () => {
    it("insert → queryByParams / queryById 往返，写后直读表即见", async () => {
        const h = await openHarness();
        try {
            const first = server("zhiyu", { description: "智语", timeoutMs: 45_000 });
            const second = server("other", { createdAtMs: 200, updatedAtMs: 200 });
            unwrap(await h.manager.insert(first));
            unwrap(await h.manager.insert(second));
            // 读行现返回 DTO（DO 字段 + 已解析令牌/会话编号）：none 鉴权且无会话 → 两个解析位均 null。
            assert.deepEqual(unwrap(await h.manager.queryById("zhiyu")), new McpServerDto(first, null, null));
            assert.deepEqual(unwrap(await h.manager.queryByParams({})).map((row) => row.id), ["zhiyu", "other"]);
            assert.deepEqual(unwrap(await h.manager.queryByParams({ enabled: true })).map((row) => row.id), ["zhiyu", "other"]);
            unwrap(await h.repository.deleteByParams({ id: "other" }));
            assert.deepEqual(unwrap(await h.manager.queryByParams({})).map((row) => row.id), ["zhiyu"], "删行后直接读表即跟上");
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
            assert.equal(unwrap(await h.manager.queryById("a"))?.description, "原值");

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
            assert.equal(unwrap(await h.manager.queryById("a"))?.description, "");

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

    it("updateByParams 只改传了的列；落库失败不改行也不碰密钥", async () => {
        const h = await openHarness();
        try {
            const bearerRef = McpSecretRefs.bearer("a");
            unwrap(await h.repository.insert(bearerServer("a")));
            unwrap(await h.secretManager.insertByRef(bearerRef, "old-token"));
            const updated = unwrap(await h.manager.updateByParams({ id: "a", description: "改过", settings: { timeoutMs: 5_000 }, updatedAtMs: 500 }));
            assert.equal(updated, 1);
            const after = unwrap(await h.manager.queryById("a"));
            assert.equal(after?.description, "改过");
            assert.equal(after?.url, "https://a.example.com/mcp");
            assert.equal(after?.authType, "bearer");
            assert.equal(after?.secretRef, bearerRef);
            assert.deepEqual(after?.settings, { timeoutMs: 5_000 });
            assert.equal(unwrap(await h.secretManager.queryByRef(bearerRef)), "old-token", "成功改行也不碰密钥");
            assert.equal(unwrap(await h.manager.updateByParams({ id: "missing", description: "x" })), 0);

            await h.conn.execute("CREATE TRIGGER fail_mcp_update BEFORE UPDATE ON mcp_server BEGIN SELECT RAISE(ABORT, 'inject-update'); END;");
            unwrapErr(await h.manager.updateByParams({ id: "a", description: "不应落库" }));
            assert.equal(unwrap(await h.secretManager.queryByRef(bearerRef)), "old-token");
            assert.equal(unwrap(await h.manager.queryById("a"))?.description, "改过");
        } finally {
            await h.close();
        }
    });

    it("deleteByParams 删行并清 bearer / headers / session 三类密钥；空条件拒绝", async () => {
        const h = await openHarness();
        try {
            // 删行清的是 bearer / headers / session 三类（OAuth 状态已搬进行上
            // settings.oauth、随行走，不再是 secret；McpSecretRefKind 同口径）。
            unwrap(await h.repository.insert(bearerServer("a")));
            unwrap(await h.secretManager.insertByRef(McpSecretRefs.bearer("a"), "b"));
            unwrap(await h.secretManager.insertByRef(McpSecretRefs.headers("a"), "{}"));
            unwrap(await h.secretManager.insertByRef(McpSecretRefs.session("a"), "sess-1"));
            assert.equal(unwrap(await h.manager.deleteByParams({ id: "a" })), 1);
            assert.equal(unwrap(await h.manager.queryById("a")), null);
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.bearer("a"))), null);
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.headers("a"))), null);
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.session("a"))), null);
            assert.deepEqual(unwrap(await h.manager.queryByParams({})), []);
            const invalid = unwrapErr(await h.manager.deleteByParams({}));
            assert.ok(AppErrorOps.is(invalid, "INFRA_VALIDATION_FAILED"));
        } finally {
            await h.close();
        }
    });

    it("updateToolStatus 写工具状态（enabled / disabled）；服务器不存在报错", async () => {
        const h = await openHarness();
        try {
            unwrap(await h.repository.insert(server("a")));
            unwrap(await h.manager.updateToolStatus("a", "write", "disabled"));
            assert.deepEqual(unwrap(await h.manager.queryById("a"))?.tools, { write: { status: "disabled" } });
            unwrap(await h.manager.updateToolStatus("a", "write", "enabled"));
            assert.deepEqual(unwrap(await h.manager.queryById("a"))?.tools, { write: { status: "enabled" } });
            const missing = unwrapErr(await h.manager.updateToolStatus("missing", "read", "disabled"));
            assert.ok(AppErrorOps.is(missing, "INFRA_VALIDATION_FAILED"));
        } finally {
            await h.close();
        }
    });

    it("renameById 换编号：改主键行、bearer / headers / session 三类密钥迁到新 ref 并清旧引用，保留工具状态与创建时间", async () => {
        const h = await openHarness();
        try {
            // 换编号迁移的三类 secret 是 bearer / headers / session；OAuth 状态
            // 已搬进行上 settings.oauth（随行走/留在行上），不再是独立 secret。
            const oldTools = { write: { status: "disabled" as const } };
            unwrap(await h.repository.insert(bearerServer("old", { tools: oldTools, createdAtMs: 123 })));
            unwrap(await h.secretManager.insertByRef(McpSecretRefs.bearer("old"), "plain-bearer"));
            unwrap(await h.secretManager.insertByRef(McpSecretRefs.headers("old"), "{}"));
            unwrap(await h.secretManager.insertByRef(McpSecretRefs.session("old"), "sess-1"));
            const outcome = unwrap(await h.manager.renameById("old", bearerServer("new", { description: "换了" })));
            assert.equal(outcome.oauthMigrated, true);
            assert.equal(unwrap(await h.manager.queryById("old")), null);
            const renamed = unwrap(await h.manager.queryById("new"));
            assert.equal(renamed?.description, "换了");
            assert.equal(renamed?.secretRef, McpSecretRefs.bearer("new"));
            assert.deepEqual(renamed?.tools, oldTools);
            assert.equal(renamed?.createdAtMs, 123);
            assert.ok((renamed?.updatedAtMs ?? 0) > 0);
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.bearer("new"))), "plain-bearer");
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.headers("new"))), "{}");
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.session("new"))), "sess-1");
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.bearer("old"))), null);
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.headers("old"))), null);
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.session("old"))), null);
            assert.deepEqual(unwrap(await h.manager.queryByParams({})).map((row) => row.id), ["new"]);
        } finally {
            await h.close();
        }
    });

    it("renameById 换编号沿用迁移的 bearer；同编号只更新行不动密钥、OAuth 状态随行保留", async () => {
        const h = await openHarness();
        try {
            unwrap(await h.repository.insert(bearerServer("old")));
            unwrap(await h.secretManager.insertByRef(McpSecretRefs.bearer("old"), "old-token"));
            unwrap(await h.manager.renameById("old", bearerServer("new")));
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.bearer("new"))), "old-token");
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.bearer("old"))), null);

            const same = unwrap(await h.manager.renameById("new", bearerServer("new", { description: "原地改" })));
            assert.equal(same.oauthMigrated, true);
            assert.equal(unwrap(await h.manager.queryById("new"))?.description, "原地改");
            assert.equal(unwrap(await h.secretManager.queryByRef(McpSecretRefs.bearer("new"))), "old-token", "同编号不动密钥");

            // 同编号原地改：行上已有的 OAuth 授权态不被表单侧配置冲掉
            //（updateByParams 合并语义：settings.oauth 只由授权流程写）。
            unwrap(await h.repository.insert(server("s", { authType: "oauth", oauth: { tokens: { accessToken: "x" } } })));
            unwrap(await h.manager.setBearerKey("s", "tok"));
            unwrap(await h.manager.renameById("s", server("s", { authType: "oauth", description: "原地改" })));
            const kept = unwrap(await h.manager.queryById("s"));
            assert.equal(kept?.description, "原地改");
            assert.ok(kept?.settings.oauth?.tokens != null, "OAuth 授权态应随行保留");
            assert.equal(unwrap(await h.manager.hasBearerKey("s")), true, "bearer 密钥不动");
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

    // 旧「renameById OAuth 搬迁失败降级：oauthMigrated=false」用例已退役：
    // OAuth 状态已从独立 secret（mcp/{id}/oauth）搬进行上 settings.oauth、随行走，
    // renameById 不再有可失败的 OAuth 密钥搬迁步骤——oauthMigrated 在现行实现里
    // 恒为 true（见 mcp.manager.ts renameById 各成功分支），false 降级分支不存在。

    it("OAuth 授权态与 bearer 密钥读写：oauthStates 只列 oauth server、无 tokens 按未授权", async () => {
        const h = await openHarness();
        try {
            // 授权态读的是行上 settings.oauth（有 tokens 即已授权），不再是 secret 库
            // 里的 mcp/{id}/oauth 键；「损坏 JSON 按未授权」随 secret 形态退役——
            // 无 tokens（含空对象）即未授权。
            unwrap(await h.repository.insert(server("o1", { authType: "oauth", oauth: { tokens: { accessToken: "x" } } })));
            unwrap(await h.repository.insert(server("o2", { authType: "oauth" })));
            unwrap(await h.repository.insert(server("plain")));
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
    it("服务逐方法转调管理器与运行时面：CRUD、密钥、OAuth 状态与连接面", async () => {
        const h = await openHarness();
        try {
            const first = server("svc");
            unwrap(await h.service.insert(first));
            assert.deepEqual(unwrap(await h.service.queryById("svc")), new McpServerDto(first, null, null));
            assert.equal(unwrap(await h.service.queryByParams({})).length, 1);

            unwrap(await h.service.updateByParams({ id: "svc", description: "服务改" }));
            assert.equal(unwrap(await h.service.queryById("svc"))?.description, "服务改");
            unwrap(await h.service.updateToolStatus("svc", "read", "disabled"));
            assert.deepEqual(unwrap(await h.service.queryById("svc"))?.tools, { read: { status: "disabled" } });
            unwrap(await h.service.setBearerKey("svc", "key"));
            assert.equal(unwrap(await h.service.hasBearerKey("svc")), true);
            unwrap(await h.service.clearBearerKey("svc"));
            assert.equal(unwrap(await h.service.hasBearerKey("svc")), false);
            assert.deepEqual(unwrap(await h.service.oauthStates()), []);
            // 旧 serverTools / serverStatuses 已退役：工具面现走 listEnabledTools，
            // 连接状态面（pending 等）随 McpClient 重建归 InFlightRequest 通道，不在服务行上。
            assert.equal(unwrap(await h.service.listEnabledTools()).length, 0);
            unwrap(await h.service.deleteById("svc"));
            assert.equal(unwrap(await h.service.queryById("svc")), null);
        } finally {
            await h.close();
        }
    });
});
