import {  BUILTIN_PROVIDER_UUID_OPENAI  } from "../../src/internal/domain/model/provider/builtin-providers.js";
import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import {  freshCore, registerInternalRow  } from "../helpers/fresh-core.js";
import {  DefaultModelRequestService  } from "../../src/internal/domain/manager/provider/model-request.manager.js";
import type { SecretStore } from "../../src/api/driver/sksp.js";
import {  TransportRegistry  } from "../../src/api/driver/transport.js";
import { FetchTransportForTests } from "../helpers/fetch-transport.js";
import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../helpers/novel-master-fixture.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  AbortScopeFactory  } from "../../src/internal/domain/component/abort/abort-scope-factory.js";

function memorySecretStore(): SecretStore {
    const map = new Map<string, string>();
    return {
        async get(ref) {
            return map.get(ref) ?? null;
        },
        async has(ref) {
            return map.has(ref);
        },
        async set(ref, plain) {
            map.set(ref, plain);
        },
        async delete(ref) {
            return map.delete(ref);
        },
    };
}


novelMasterTestFixture();

// modelRequests 行体在 dist 模块图里消费 Registry（模块级单例不进登记表），经
// core.get 取行会拿不到本文件注册进 src Registry 的 mock adapter（跨模块实例）。
// 服务改为 src 世界直接构造：依赖经 CoreContainer 行间取与行体同语义，mock 生效。
const makeModelRequests = () => new DefaultModelRequestService();

describe("ModelRequestService saved model sampling", () => {
    it("merges enabled settings.sampling when options.sampling omitted", async () => {
        TransportRegistry.clear();
        let capturedBody: Record<string, unknown> | undefined;
        const fetchFn = mock.fn(async (_input: unknown, init?: RequestInit) => {
            capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
            return new Response(
                JSON.stringify({
                    choices: [{ message: { content: "ok" } }],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });
        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });

        const ctx = getNovelMasterTestContext();
        try {
            const secrets = memorySecretStore();
            const core = freshCore(ctx.conn);
            registerInternalRow("compositeSecretStore", secrets);
            const bundle = core.get("providerModelService");
            const modelRequests = makeModelRequests();
            await secrets.set(`provider/${BUILTIN_PROVIDER_UUID_OPENAI}/apiKey`, "sk-test");
            const saved = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "profile-merge"));
            await bundle.updateSettings(saved.id, {
                sampling: {
                    enabled: true,
                    params: { protocol: "openai", openai: { temperature: 0.25 } },
                },
            });

            await modelRequests.request(saved.id, "hi", {
                system: "test",
                scope: AbortScopeFactory.create(),
            });
            assert.equal(capturedBody?.temperature, 0.25);
        } finally {
            TransportRegistry.clear();
        }
    });

    it("disabled or absent sampling does not set sampling", async () => {
        TransportRegistry.clear();
        let capturedBody: Record<string, unknown> | undefined;
        const fetchFn = mock.fn(async (_input: unknown, init?: RequestInit) => {
            capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
            return new Response(
                JSON.stringify({
                    choices: [{ message: { content: "ok" } }],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });
        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });

        const ctx = getNovelMasterTestContext();
        try {
            const secrets = memorySecretStore();
            const core = freshCore(ctx.conn);
            registerInternalRow("compositeSecretStore", secrets);
            const bundle = core.get("providerModelService");
            const modelRequests = makeModelRequests();
            await secrets.set(`provider/${BUILTIN_PROVIDER_UUID_OPENAI}/apiKey`, "sk-test");
            const saved = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "no-profile"));
            await modelRequests.request(saved.id, "hi", {
                system: "test",
                scope: AbortScopeFactory.create(),
            });
            assert.equal(capturedBody?.temperature, undefined);
        } finally {
            TransportRegistry.clear();
        }
    });

    it("consumes persisted retry policy in wired modelRequests path", async () => {
        TransportRegistry.clear();
        let callCount = 0;
        const fetchFn = mock.fn(async (_input: unknown, _init?: RequestInit) => {
            callCount += 1;
            if (callCount === 1) {
                return new Response(
                    JSON.stringify({ error: { message: "upstream failed" } }),
                    { status: 500, headers: { "Content-Type": "application/json" } },
                );
            }
            return new Response(
                JSON.stringify({
                    choices: [{ message: { content: "ok" } }],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });
        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });

        const ctx = getNovelMasterTestContext();
        try {
            const secrets = memorySecretStore();
            const core = freshCore(ctx.conn);
            registerInternalRow("compositeSecretStore", secrets);
            const bundle = core.get("providerModelService");
            const modelRequests = makeModelRequests();
            // setPolicy 已随死方法移除：setup 直写 KKV（模块 nm-model-retry、键 policy，
            // 与 DefaultModelRetryPolicyService 的存储键一致）。KKV 行复用同代 core 取：
            // 再调一次 freshCore 会 install 换代（entries 整体清空），把上面 register
            // 进条目的 memorySecretStore 一并冲掉（行工厂回落本代 skspDb 假件、读空）。
            const kkv = core.get("kkvService");
            await kkv.set("nm-model-retry", "policy", JSON.stringify({
                maxRetries: 1,
                baseDelayMs: 0,
                maxDelayMs: 0,
                jitterRatio: 0,
            }));
            await secrets.set(`provider/${BUILTIN_PROVIDER_UUID_OPENAI}/apiKey`, "sk-test");
            const saved = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "retry-policy"));

            const out = unwrap(await modelRequests.request(saved.id, "hi", {
                system: "test",
                scope: AbortScopeFactory.create(),
            }));
            assert.equal(out.assistantText, "ok");
            assert.equal(callCount, 2);
        } finally {
            TransportRegistry.clear();
        }
    });
});
