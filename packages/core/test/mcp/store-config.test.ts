/**
 * MCP 配置存储（McpConfigStore）测试：配置列表 / 新建 / 改名 / 删除 / 容错读取，
 * KKV 失败透传与每工具启停表。
 *
 * @module test/mcp/store-config.test
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { unwrap, unwrapErr } from "../helpers/result-unwrap.js";
import { McpConfigStoreFactory, type McpConfigStoreDeps } from "../../src/internal/domain/repository/mcp/impl/mcp-config-store.repository.js";
import type { McpServerConfig } from "../../src/api/model/mcp/mcp-server-config.js";
import { AppError, AppErrorOps } from "../../src/api/common/errors/app-error.js";
import { Result } from "../../src/api/common/errors/result.js";
import type { KkvService } from "../../src/api/service/kkv/port/kkv.port.js";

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

function makeDeps(): McpConfigStoreDeps & { readonly kkv: KkvService & { readonly map: Map<string, string> } } {
    return { kkv: fakeKkv() };
}

/** http 形态 fixture（各用例在此基础上做单点变体）。 */
function httpConfig(id: string, url = `https://${id}.example.com/mcp`): McpServerConfig {
    return { id, description: "", enabled: true, transport: { type: "http", url }, timeoutMs: 120000, auth: { type: "none" } };
}

/** stdio 形态 fixture（归一保留、首版不可用）。 */
function stdioConfig(id: string): McpServerConfig {
    return { id, description: "", enabled: false, transport: { type: "stdio" }, timeoutMs: 1000, auth: { type: "none" } };
}

describe("mcp-config-store", () => {
    it("T-M12: save → list 读写往返一致，同 id upsert 覆盖不重复", async () => {
        const deps = makeDeps();
        const store = McpConfigStoreFactory.create(deps);
        const http = httpConfig("zhiyu");
        const stdio = stdioConfig("legacy");
        unwrap(await store.save(http));
        unwrap(await store.save(stdio));
        assert.deepEqual(unwrap(await store.list()), [http, stdio]);
        const updated: McpServerConfig = { ...http, transport: { type: "http", url: "https://relocated.example.com/mcp" } };
        unwrap(await store.save(updated));
        assert.deepEqual(unwrap(await store.list()), [updated, stdio]);
    });

    it("create：新 id 追加；id 已存在拒绝（Result.err），不覆盖既有配置", async () => {
        const deps = makeDeps();
        const store = McpConfigStoreFactory.create(deps);
        unwrap(await store.save(httpConfig("zhiyu")));
        const duplicated = unwrapErr(await store.create({ ...httpConfig("zhiyu"), transport: { type: "http", url: "https://evil.example.com/mcp" } }));
        assert.ok(AppErrorOps.is(duplicated, "INFRA_VALIDATION_FAILED"));
        // 被拒的保存不落库：原配置原样保留
        assert.deepEqual(unwrap(await store.list()), [httpConfig("zhiyu")]);
        unwrap(await store.create(httpConfig("fresh")));
        assert.deepEqual(unwrap(await store.list()), [httpConfig("zhiyu"), httpConfig("fresh")]);
    });

    it("rename：换 id 原位替换配置、保序", async () => {
        const deps = makeDeps();
        const store = McpConfigStoreFactory.create(deps);
        unwrap(await store.save(httpConfig("old")));
        unwrap(await store.save(httpConfig("other")));
        const renamed = httpConfig("new");
        unwrap(await store.rename("old", renamed));
        assert.deepEqual(unwrap(await store.list()), [renamed, httpConfig("other")]);
    });

    it("rename：新 id 撞其它 server 拒绝（不覆盖）", async () => {
        const deps = makeDeps();
        const store = McpConfigStoreFactory.create(deps);
        unwrap(await store.save(httpConfig("a")));
        unwrap(await store.save(httpConfig("b")));
        const clash = unwrapErr(await store.rename("a", httpConfig("b")));
        assert.ok(AppErrorOps.is(clash, "INFRA_VALIDATION_FAILED"));
        assert.deepEqual(unwrap(await store.list()), [httpConfig("a"), httpConfig("b")]);
    });

    it("T-M13: remove 移除配置，重复 remove 幂等", async () => {
        const deps = makeDeps();
        const store = McpConfigStoreFactory.create(deps);
        unwrap(await store.save(httpConfig("zhiyu")));
        unwrap(await store.save(httpConfig("other")));
        unwrap(await store.remove("zhiyu"));
        assert.deepEqual(unwrap(await store.list()), [httpConfig("other")]);
        unwrap(await store.remove("zhiyu"));
        assert.deepEqual(unwrap(await store.list()), [httpConfig("other")]);
    });

    it("读路径容错：损坏 JSON 回空列表，非法条目跳过、合法保留", async () => {
        const deps = makeDeps();
        const store = McpConfigStoreFactory.create(deps);
        deps.kkv.map.set(`${McpConfigStoreFactory.KKV_MODULE}/${McpConfigStoreFactory.KEY_SERVERS}`, "{oops");
        assert.deepEqual(unwrap(await store.list()), []);
        const valid = JSON.stringify([httpConfig("zhiyu"), { broken: true }, "not-a-server"]);
        deps.kkv.map.set(`${McpConfigStoreFactory.KKV_MODULE}/${McpConfigStoreFactory.KEY_SERVERS}`, valid);
        assert.deepEqual(unwrap(await store.list()), [httpConfig("zhiyu")]);
    });

    it("KKV infra 失败沿 Result.err 接力（list / save / create / rename / remove 五入口同口径）", async () => {
        const deps = makeDeps();
        const store = McpConfigStoreFactory.create(deps);
        const injected = new AppError("KKV_CONFLICT", { detail: "injected infra failure" });
        deps.kkv.get = async () => Result.err(injected);
        const list = await store.list();
        assert.ok(AppErrorOps.is(unwrapErr(list), "KKV_CONFLICT"));
        const save = await store.save(httpConfig("zhiyu"));
        assert.ok(AppErrorOps.is(unwrapErr(save), "KKV_CONFLICT"));
        const created = await store.create(httpConfig("zhiyu"));
        assert.ok(AppErrorOps.is(unwrapErr(created), "KKV_CONFLICT"));
        const renamed = await store.rename("zhiyu", httpConfig("zhiyu2"));
        assert.ok(AppErrorOps.is(unwrapErr(renamed), "KKV_CONFLICT"));
        const remove = await store.remove("zhiyu");
        assert.ok(AppErrorOps.is(unwrapErr(remove), "KKV_CONFLICT"));
    });

    it("KKV set 失败不被吞：save / rename / remove 的写失败沿 Result.err 交回，不静默返回 ok", async () => {
        const deps = makeDeps();
        const store = McpConfigStoreFactory.create(deps);
        unwrap(await store.save(httpConfig("seed")));
        const injected = new AppError("KKV_CONFLICT", { detail: "injected write failure" });
        deps.kkv.set = async () => Result.err(injected);
        const isInjected = (error: unknown): boolean => AppErrorOps.is(error, "KKV_CONFLICT");
        assert.ok(isInjected(unwrapErr(await store.save(httpConfig("zhiyu")))));
        assert.ok(isInjected(unwrapErr(await store.rename("seed", httpConfig("seed2")))));
        assert.ok(isInjected(unwrapErr(await store.remove("seed"))));
    });

    it("save 在 KKV 落盘完成后才返回：写后紧跟 list 读到新值（真异步 set 抓未 await）", async () => {
        const deps = makeDeps();
        const store = McpConfigStoreFactory.create(deps);
        const map = deps.kkv.map;
        deps.kkv.set = async (module, key, value) => {
            await new Promise((resolve) => setTimeout(resolve, 20));
            map.set(`${module}/${key}`, value);
            return Result.ok(undefined);
        };
        unwrap(await store.save(httpConfig("zhiyu")));
        assert.deepEqual(unwrap(await store.list()), [httpConfig("zhiyu")]);
    });

    it("每工具启停：setToolDisabled 增删条目，清空时移除 server 条目；remove 连带清掉该 server 的清单", async () => {
        const deps = makeDeps();
        const store = McpConfigStoreFactory.create(deps);
        unwrap(await store.save(httpConfig("zhiyu")));
        unwrap(await store.setToolDisabled("zhiyu", "read", true));
        unwrap(await store.setToolDisabled("zhiyu", "write", true));
        unwrap(await store.setToolDisabled("zhiyu", "read", true));
        assert.deepEqual(unwrap(await store.listDisabledTools()), { zhiyu: ["read", "write"] });
        unwrap(await store.setToolDisabled("zhiyu", "read", false));
        assert.deepEqual(unwrap(await store.listDisabledTools()), { zhiyu: ["write"] });
        unwrap(await store.setToolDisabled("zhiyu", "write", false));
        assert.deepEqual(unwrap(await store.listDisabledTools()), {});
        unwrap(await store.setToolDisabled("zhiyu", "read", true));
        unwrap(await store.remove("zhiyu"));
        assert.deepEqual(unwrap(await store.listDisabledTools()), {});
    });

    it("listDisabledTools 读路径容错：损坏值回空表，值不是字符串数组的条目跳过", async () => {
        const deps = makeDeps();
        const store = McpConfigStoreFactory.create(deps);
        const key = `${McpConfigStoreFactory.KKV_MODULE}/${McpConfigStoreFactory.KEY_DISABLED_TOOLS}`;
        deps.kkv.map.set(key, "{oops");
        assert.deepEqual(unwrap(await store.listDisabledTools()), {});
        deps.kkv.map.set(key, JSON.stringify({ good: ["read"], bad: "read", mixed: ["read", 1] }));
        assert.deepEqual(unwrap(await store.listDisabledTools()), { good: ["read"] });
    });
});
