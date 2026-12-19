import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { unwrap, unwrapErr } from "../helpers/result-unwrap.js";
import { registerInternalRow } from "../helpers/fresh-core.js";
import { McpServerRename } from "../../src/internal/domain/manager/mcp/rename-mcp-server.manager.js";
import { McpConfigStoreFactory } from "../../src/internal/domain/repository/mcp/impl/mcp-config-store.repository.js";
import { McpSecretRefs } from "../../src/internal/domain/repository/mcp/port/mcp-config-store.port.js";
import type { McpServerConfig } from "../../src/api/model/mcp/mcp-server-config.js";
import { AppError, AppErrorOps } from "../../src/api/common/errors/app-error.js";
import { Result } from "../../src/api/common/errors/result.js";
import type { KkvService } from "../../src/api/service/kkv/port/kkv.port.js";

/**
 * McpServerRename.withAfterStep（换 ID 编排）：锁「rename → afterRename」的
 * 顺序、密钥复制与回滚链——afterRename 失败按旧配置改回旧 ID，不留「配置已改名、
 * 密钥写了一半」的状态。
 *
 * @module test/mcp/rename-mcp-server.test
 */

/** 内存 fake 密钥管理器：明文落 Map，签名与 SecretManager 的 MCP 用法一致。 */
function fakeSecretManager() {
    const map = new Map<string, string>();
    return {
        map,
        async queryByRefs(refs: readonly string[]): Promise<Result<Record<string, string>, AppError>> {
            const found: Record<string, string> = {};
            for (const ref of refs) {
                const value = map.get(ref);
                if (value !== undefined) {
                    found[ref] = value;
                }
            }
            return Result.ok(found);
        },
        async queryByRef(ref: string): Promise<Result<string | null, AppError>> {
            return Result.ok(map.get(ref) ?? null);
        },
        async insertByRef(ref: string, plain: string): Promise<Result<void, AppError>> {
            map.set(ref, plain);
            return Result.ok(undefined);
        },
        async deleteByRefs(refs: readonly string[]): Promise<Result<number, AppError>> {
            let deleted = 0;
            for (const ref of refs) {
                if (map.delete(ref)) {
                    deleted += 1;
                }
            }
            return Result.ok(deleted);
        },
    };
}

/** 内存 fake KkvService：缺 key 返回 KKV_NOT_FOUND（与生产同语义）。 */
function fakeKkv(): KkvService & { readonly map: Map<string, string> } {
    const map = new Map<string, string>();
    return {
        map,
        async listKeys(module) {
            return Result.ok([...map.keys()].filter((composite) => composite.startsWith(`${module}/`)).map((composite) => composite.slice(module.length + 1)));
        },
        async get(module, key) {
            const value = map.get(`${module}/${key}`);
            if (value == null) return Result.err(new AppError("KKV_NOT_FOUND", { module, key }));
            return Result.ok(value);
        },
        async set(module, key, value) {
            map.set(`${module}/${key}`, value);
            return Result.ok(undefined);
        },
        async delete(module, key) {
            const composite = `${module}/${key}`;
            if (!map.has(composite)) return Result.err(new AppError("KKV_NOT_FOUND", { module, key }));
            map.delete(composite);
            return Result.ok(undefined);
        },
    };
}

/**
 * withAfterStep 在方法体内现造配置存储，密钥管理器经 secretManager 行取——
 * 假件登记进 kkvService / secretManager 两个行，store 由同一份假 kkv 现造。
 */
function makeStore(): { readonly store: ReturnType<typeof McpConfigStoreFactory.create>; readonly secretManager: ReturnType<typeof fakeSecretManager> } {
    const kkv = fakeKkv();
    const secretManager = fakeSecretManager();
    registerInternalRow("kkvService", kkv);
    registerInternalRow("secretManager", secretManager as never);
    return { store: McpConfigStoreFactory.create({ kkv }), secretManager };
}

/** http 形态 fixture。 */
function httpConfig(id: string, url = `https://${id}.example.com/mcp`): McpServerConfig {
    return { id, description: "", enabled: true, transport: { type: "http", url }, timeoutMs: 120000, auth: { type: "none" } };
}

describe("McpServerRename.withAfterStep", () => {
    it("rename 成功后执行 afterRename（编排顺序：先改名后收尾）", async () => {
        const { store } = makeStore();
        unwrap(await store.save(httpConfig("old")));
        const order: string[] = [];
        const outcome = unwrap(await McpServerRename.withAfterStep("old", httpConfig("new"), async () => {
            order.push("afterRename");
        }));
        assert.equal(outcome.oauthMigrated, true);
        assert.deepEqual(unwrap(await store.list()), [httpConfig("new")]);
        assert.deepEqual(order, ["afterRename"]);
    });

    it("afterRename 失败 → 按旧配置改回旧 ID（回滚链），错因交回不吞，旧密钥保留、新 ref 清掉", async () => {
        const { store, secretManager } = makeStore();
        unwrap(await store.save(httpConfig("old")));
        secretManager.map.set(McpSecretRefs.bearer("old"), "plain-bearer");
        const failed = unwrapErr(await McpServerRename.withAfterStep("old", httpConfig("new"), async () => {
            throw new Error("bearer write failed");
        }));
        assert.ok(AppErrorOps.is(failed, "INFRA_UNEXPECTED_ERROR"));
        assert.ok(failed.message.includes("bearer write failed"));
        assert.deepEqual(unwrap(await store.list()), [httpConfig("old")]);
        assert.equal(secretManager.map.get(McpSecretRefs.bearer("old")), "plain-bearer");
        assert.equal(secretManager.map.has(McpSecretRefs.bearer("new")), false);
    });

    it("rename 失败（新 ID 撞别的 server）→ 配置原样保留，直接交回失败", async () => {
        const { store } = makeStore();
        unwrap(await store.save(httpConfig("old")));
        unwrap(await store.save(httpConfig("taken")));
        const clash = unwrapErr(await McpServerRename.withAfterStep("old", httpConfig("taken")));
        assert.ok(AppErrorOps.is(clash, "INFRA_VALIDATION_FAILED"));
        assert.deepEqual(unwrap(await store.list()), [httpConfig("old"), httpConfig("taken")]);
    });

    it("oldId === config.id 时只是普通保存（不走 rename 编排）", async () => {
        const { store } = makeStore();
        unwrap(await store.save(httpConfig("same")));
        const outcome = unwrap(await McpServerRename.withAfterStep("same", httpConfig("same", "https://moved.example.com/mcp")));
        assert.equal(outcome.oauthMigrated, true);
        assert.deepEqual(unwrap(await store.list()), [httpConfig("same", "https://moved.example.com/mcp")]);
    });

    it("换 ID 复制 bearer / headers / oauth 密钥到新 ref，旧 ref 清掉", async () => {
        const { store, secretManager } = makeStore();
        unwrap(await store.save(httpConfig("old")));
        unwrap(await store.save(httpConfig("other")));
        secretManager.map.set(McpSecretRefs.bearer("old"), "plain-bearer");
        secretManager.map.set(McpSecretRefs.headers("old"), "{}");
        secretManager.map.set(McpSecretRefs.oauth("old"), '{"tokens":{}}');
        const outcome = unwrap(await McpServerRename.withAfterStep("old", httpConfig("new")));
        assert.equal(outcome.oauthMigrated, true);
        assert.deepEqual(unwrap(await store.list()), [httpConfig("new"), httpConfig("other")]);
        assert.equal(secretManager.map.get(McpSecretRefs.bearer("new")), "plain-bearer");
        assert.equal(secretManager.map.get(McpSecretRefs.headers("new")), "{}");
        assert.equal(secretManager.map.get(McpSecretRefs.oauth("new")), '{"tokens":{}}');
        assert.equal(secretManager.map.has(McpSecretRefs.bearer("old")), false);
        assert.equal(secretManager.map.has(McpSecretRefs.headers("old")), false);
        assert.equal(secretManager.map.has(McpSecretRefs.oauth("old")), false);
    });

    it("oauth 键搬迁失败 → oauthMigrated=false，换 ID 照常完成", async () => {
        const { store, secretManager } = makeStore();
        unwrap(await store.save(httpConfig("a")));
        secretManager.map.set(McpSecretRefs.oauth("a"), '{"tokens":{}}');
        secretManager.insertByRef = async (ref, plain) => {
            if (ref === McpSecretRefs.oauth("a2")) {
                throw new AppError("INFRA_UNEXPECTED_ERROR", { detail: "injected" });
            }
            secretManager.map.set(ref, plain);
            return Result.ok(undefined);
        };
        const moved = unwrap(await McpServerRename.withAfterStep("a", httpConfig("a2")));
        assert.equal(moved.oauthMigrated, false);
        assert.deepEqual(unwrap(await store.list()).map((config) => config.id), ["a2"]);
    });
});
