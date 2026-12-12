import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import {  CoreServices  } from "@novel-master/core/registry";
import {  SqliteProviderRepository  } from "../../src/internal/domain/repo/provider/impl/sqlite-provider.repository.js";
import {  SqliteSavedModelRepository  } from "../../src/internal/domain/repo/provider/impl/sqlite-saved-model.repository.js";
import type { ModelRetryPolicy } from "../../src/internal/domain/model/provider/model-retry-policy.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  BUILTIN_PROVIDER_UUID_OPENAI  } from "../../src/internal/domain/model/provider/builtin-providers.js";
import {  AppError, AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import {  Result  } from "../../src/api/common/errors/either.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  AbortScopeFactory  } from "../../src/internal/domain/component/abort/create-abort-scope.js";
import {  DefaultModelRequestService  } from "../../src/internal/domain/manager/provider/model-request.manager.js";
import type { LlmProtocolAdapter } from "../../src/internal/domain/repo/llm/port/adapter.port.js";
import type { ProviderRepository } from "../../src/internal/domain/repo/provider/port/provider.port.js";
import type { SavedModelRepository } from "../../src/internal/domain/repo/provider/port/saved-model.port.js";
import type { SecretStore } from "../../src/internal/domain/model/sksp/secret-store.js";
import type { DefaultModelRetryPolicyService } from "../../src/internal/domain/manager/provider/model-retry-policy.manager.js";
import {  DefaultSavedModelSettings  } from "../../src/internal/domain/manager/provider/default-saved-model-settings.manager.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

// di 测试改道（对象装配方案「测试」节）：本模块无库，conn 用空壳占位；freshCore 装
// 一代并把登记表绑给 CoreInternal（模块顶层 savedModels 常量就要经内部行取
// DefaultSavedModelSettings），后续 installStubs 各行假件 register 盖条目。
freshCore({} as TdbcConnection);
const defaultSavedModelSettings: DefaultSavedModelSettings = getInternalRow("defaultSavedModelSettings");

const providerRepo: ProviderRepository = {
    list: async () => Result.ok([]),
    findById: async () => Result.ok({
        id: BUILTIN_PROVIDER_UUID_OPENAI,
        builtinKey: null,
        protocol: "openai",
        baseUrl: "https://api.openai.com/v1",
        displayName: "OpenAI",
        secretRef: null,
        headers: {},
        isBuiltin: false,
        createdAtMs: 0,
        updatedAtMs: 0,
    }),
    insert: async () => undefined,
    update: async () => undefined,
    delete: async () => false,
};

const SAVED_MODEL_ID = "00000000-0000-4000-8000-000000000001";

const savedModels: SavedModelRepository = {
    listByProvider: async () => Result.ok([]),
    findById: async (id) =>
        id === SAVED_MODEL_ID
            ? Result.ok({
                    id: SAVED_MODEL_ID,
                    providerId: BUILTIN_PROVIDER_UUID_OPENAI,
                    vendorModelId: "gpt-4o-mini",
                    modelName: "gpt-4o-mini",
                    settings: defaultSavedModelSettings.of("gpt-4o-mini"),
                    enabled: true,
                    createdAtMs: 0,
                    updatedAtMs: 0,
                })
            : Result.ok(null),
    insert: async () => undefined,
    updateById: async () => undefined,
    deleteById: async () => false,
    deleteByProvider: async () => undefined,
};

const secretStore: SecretStore = {
    get: async () => "k",
    set: async () => undefined,
    delete: async () => undefined,
};

const noRetryPolicies: Pick<DefaultModelRetryPolicyService, "getPolicy"> = {
    getPolicy: async () => Result.ok(null),
};

/**
 * di 测试改道（对象装配方案「测试」节）：DefaultModelRequestService 依赖改类内取值属性经
 * CoreInternal 取——providers 经 repos 行按类取、savedModelUuid / providerApiKey 是内部行、
 * retryPolicy 是公开行；resolveAdapter / retryPolicy 数值仍走 request 的 options 数据参数
 * （签名未变），经本模块级槽位透传。
 */
let currentAdapter: LlmProtocolAdapter;
let currentPolicy: ModelRetryPolicy;

function installStubs(adapter: LlmProtocolAdapter, policy: ModelRetryPolicy): void {
    currentAdapter = adapter;
    currentPolicy = policy;
    registerInternalRow("repos", {
        get: (ctor) =>
            ctor === SqliteProviderRepository
                ? (providerRepo as never)
                : (savedModels as never),
        execute: (fn) => fn({ get: (innerCtor) => installStubsReposGet(innerCtor) } as never),
        executeForResult: (fn) => fn({ get: (innerCtor) => installStubsReposGet(innerCtor) } as never),
    } as never);
    registerInternalRow("savedModelUuid", {
        assert: async (savedModelId: string) => {
            const found = await savedModels.findById(savedModelId);
            if (!found.ok || found.value == null) {
                return Result.err(new AppError("PROVIDER_MODEL_NOT_SAVED", { detail: `Model not saved: ${savedModelId}.`, modelId: savedModelId }));
            }
            return Result.ok(found.value);
        },
    } as never);
    registerInternalRow("providerApiKey", { resolve: async () => Result.ok("k") } as never);
    CoreServices.register("retryPolicy", noRetryPolicies as never);
}

function installStubsReposGet(ctor: unknown): unknown {
    return ctor === SqliteProviderRepository ? providerRepo : savedModels;
}

/** request 调用的统一 options 追加项（adapter 与重试策略走数据参数）。 */
function stubOptions(): { resolveAdapter: (kind: never) => LlmProtocolAdapter; retryPolicy: ModelRetryPolicy } {
    return {
        resolveAdapter: () => currentAdapter,
        retryPolicy: currentPolicy,
    };
}

describe("DefaultModelRequestService retry", () => {
    it("retries transient HTTP failures then succeeds", async () => {
        let calls = 0;
        const adapter: LlmProtocolAdapter = {
            kind: "openai",
            listModels: async () => ({ models: [] }),
            chat: async () => {
                calls += 1;
                if (calls < 3) {
                    throw new AppError("PROVIDER_HTTP_ERROR", "HTTP 500: upstream");
                }
                return { assistantText: "ok", blocks: [{ type: "text", text: "ok" }], raw: {} };
            },
        };
        installStubs(adapter, { maxRetries: 3, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 } as ModelRetryPolicy);
        const svc = new DefaultModelRequestService();
        const out = unwrap(await svc.request(SAVED_MODEL_ID, "hello", stubOptions()));
        assert.equal(out.assistantText, "ok");
        assert.equal(calls, 3);
    });

    it("does not retry on abort error", async () => {
        let calls = 0;
        const adapter: LlmProtocolAdapter = {
            kind: "openai",
            listModels: async () => ({ models: [] }),
            chat: async () => {
                calls += 1;
                throw new DOMException("aborted", "AbortError");
            },
        };
        installStubs(adapter, { maxRetries: 3, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 } as ModelRetryPolicy);
        const svc = new DefaultModelRequestService();
        await assert.rejects(() => svc.request(SAVED_MODEL_ID, "hello", stubOptions()));
        assert.equal(calls, 1);
    });

    it("retries on 429 then succeeds", async () => {
        let calls = 0;
        const adapter: LlmProtocolAdapter = {
            kind: "openai",
            listModels: async () => ({ models: [] }),
            chat: async () => {
                calls += 1;
                if (calls === 1) {
                    throw new AppError("PROVIDER_HTTP_ERROR", "HTTP 429: rate limited");
                }
                return { assistantText: "ok", blocks: [{ type: "text", text: "ok" }], raw: {} };
            },
        };
        installStubs(adapter, { maxRetries: 2, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 } as ModelRetryPolicy);
        const svc = new DefaultModelRequestService();
        const out = unwrap(await svc.request(SAVED_MODEL_ID, "hello", stubOptions()));
        assert.equal(out.assistantText, "ok");
        assert.equal(calls, 2);
    });

    it("retries on network failures then succeeds", async () => {
        let calls = 0;
        const adapter: LlmProtocolAdapter = {
            kind: "openai",
            listModels: async () => ({ models: [] }),
            chat: async () => {
                calls += 1;
                if (calls < 3) {
                    throw new Error("ECONNRESET");
                }
                return { assistantText: "ok", blocks: [{ type: "text", text: "ok" }], raw: {} };
            },
        };
        installStubs(adapter, { maxRetries: 3, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 } as ModelRetryPolicy);
        const svc = new DefaultModelRequestService();
        const out = unwrap(await svc.request(SAVED_MODEL_ID, "hello", stubOptions()));
        assert.equal(out.assistantText, "ok");
        assert.equal(calls, 3);
    });

    it("fails explicitly after exceeding maxRetries", async () => {
        let calls = 0;
        const adapter: LlmProtocolAdapter = {
            kind: "openai",
            listModels: async () => ({ models: [] }),
            chat: async () => {
                calls += 1;
                throw new AppError("PROVIDER_HTTP_ERROR", "HTTP 500: upstream");
            },
        };
        installStubs(adapter, { maxRetries: 2, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 } as ModelRetryPolicy);
        const svc = new DefaultModelRequestService();
        // 重试耗尽沿 Err 返回（不再 reject）。
        const failed = await svc.request(SAVED_MODEL_ID, "hello", stubOptions());
        assert.ok(!failed.ok, "重试耗尽应返回 Err");
        assert.ok(AppErrorOps.is(failed.error, "PROVIDER_HTTP_ERROR"));
        assert.equal(calls, 3);
    });

    it("does not retry when signal aborts before retry", async () => {
        let calls = 0;
        const adapter: LlmProtocolAdapter = {
            kind: "openai",
            listModels: async () => ({ models: [] }),
            chat: async () => {
                calls += 1;
                throw new AppError("PROVIDER_HTTP_ERROR", "HTTP 500: upstream");
            },
        };
        installStubs(adapter, { maxRetries: 3, baseDelayMs: 50, maxDelayMs: 50, jitterRatio: 0 } as ModelRetryPolicy);
        const svc = new DefaultModelRequestService();
        const controller = new AbortController();
        controller.abort();
        await assert.rejects(() =>
            svc.request(SAVED_MODEL_ID, "hello", { ...stubOptions(), scope: AbortScopeFactory.create({ controller }) }),
        );
        assert.equal(calls, 1);
    });

    it("T-D7: abort 形态 ProviderError（'Request aborted' 逃离 adapter 吞错窗口）绝不重试", async () => {
        let calls = 0;
        const adapter: LlmProtocolAdapter = {
            kind: "openai",
            listModels: async () => ({ models: [] }),
            chat: async () => {
                calls += 1;
                // 黑洞复现实验 r3 实锤形态：用户停止后 onabort 链 reject 的错误
                // 若逃离 adapter 吞错，不得落入「无状态码 → 默认可重试」触发僵尸重发
                throw new AppError("PROVIDER_HTTP_ERROR", { detail: "Request aborted" });
            },
        };
        installStubs(adapter, { maxRetries: 3, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 } as ModelRetryPolicy);
        const svc = new DefaultModelRequestService();
        // abort 形态 ProviderError 不可重试，沿 Err 返回（不再 reject）。
        const failed = await svc.request(SAVED_MODEL_ID, "hello", stubOptions());
        assert.ok(!failed.ok, "不可重试失败应返回 Err");
        assert.ok(AppErrorOps.is(failed.error, "PROVIDER_HTTP_ERROR"));
        assert.equal(calls, 1, "abort 形态错误不应重试");
    });

    it("T-T4: 首字前流式超时（first-chunk，黑洞耗尽整调用预算）按既有上限重试后成功", async () => {
        let calls = 0;
        const adapter: LlmProtocolAdapter = {
            kind: "openai",
            listModels: async () => ({ models: [] }),
            chat: async () => {
                calls += 1;
                if (calls < 3) {
                    // 传输层首字超时：无任何输出、无副作用，应与 429/5xx 同列可重试
                    throw new AppError("PROVIDER_STREAM_TIMEOUT", {phase: "first-chunk", timeoutMs: 120_000, detail: "LLM stream timed out after 120000ms waiting for the first chunk"});
                }
                return { assistantText: "ok", blocks: [{ type: "text", text: "ok" }], raw: {} };
            },
        };
        installStubs(adapter, { maxRetries: 3, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 } as ModelRetryPolicy);
        const svc = new DefaultModelRequestService();
        const out = unwrap(await svc.request(SAVED_MODEL_ID, "hello", stubOptions()));
        assert.equal(out.assistantText, "ok");
        assert.equal(calls, 3, "first-chunk 超时应按既有重试上限重试");
    });

    it("T-T4: 流中断超时（idle，已有部分输出）不可重试，直接上抛", async () => {
        let calls = 0;
        const adapter: LlmProtocolAdapter = {
            kind: "openai",
            listModels: async () => ({ models: [] }),
            chat: async () => {
                calls += 1;
                // 流中断：已有部分输出，不重试（避免重复输出/重复计费）
                throw new AppError("PROVIDER_STREAM_TIMEOUT", {phase: "idle", timeoutMs: 90_000, detail: "LLM stream idle for 90000ms after the last chunk"});
            },
        };
        installStubs(adapter, { maxRetries: 3, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 } as ModelRetryPolicy);
        const svc = new DefaultModelRequestService();
        // idle 超时不可重试，沿 Err 返回（不再 reject）。
        const failed = await svc.request(SAVED_MODEL_ID, "hello", stubOptions());
        assert.ok(!failed.ok, "idle 超时应返回 Err");
        assert.ok(AppErrorOps.is(failed.error, "PROVIDER_STREAM_TIMEOUT") && failed.error.details?.phase === "idle");
        assert.equal(calls, 1, "idle 超时不应重试");
    });

    it("surfaces HTTP 400 without DOMException global (React Native Hermes)", async () => {
        const g = globalThis as { DOMException?: typeof DOMException };
        const savedDom = g.DOMException;
        // @ts-expect-error simulate Hermes missing DOMException
        delete g.DOMException;
        let calls = 0;
        const adapter: LlmProtocolAdapter = {
            kind: "openai",
            listModels: async () => ({ models: [] }),
            chat: async () => {
                calls += 1;
                throw new AppError("PROVIDER_HTTP_ERROR", { detail: "HTTP 400: bad request" });
            },
        };
        installStubs(adapter, { maxRetries: 2, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 } as ModelRetryPolicy);
        const svc = new DefaultModelRequestService();
        try {
            // HTTP 400 不可重试，沿 Err 返回（不再 reject）。
            const failed = await svc.request(SAVED_MODEL_ID, "hello", stubOptions());
            assert.ok(!failed.ok, "HTTP 400 应返回 Err");
            assert.ok(AppErrorOps.is(failed.error, "PROVIDER_HTTP_ERROR"));
            assert.equal(calls, 1);
        } finally {
            if (savedDom !== undefined) {
                g.DOMException = savedDom;
            }
        }
    });

    it("T-RR-1: 已产出 text-delta 后中途失败：不得二次驱动 onStream（不重复输出/不重复计费）", async () => {
        // 裸 Error ⇒ isRetryableError 判 true，这是**修复前必然重试**的路径——正是牙齿所在。
        let calls = 0;
        const seen: string[] = [];
        const adapter: LlmProtocolAdapter = {
            kind: "openai",
            listModels: async () => ({ models: [] }),
            chat: async (req) => {
                calls += 1;
                req.onStream?.({ type: "text-delta", text: "半句" });
                throw new Error("ECONNRESET");
            },
        };
        installStubs(adapter, { maxRetries: 3, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 } as ModelRetryPolicy);
        const svc = new DefaultModelRequestService();

        // 已产出后中途失败沿 Err 返回（不再 reject）。
        const failed = await svc.request(SAVED_MODEL_ID, "hello", { ...stubOptions(),
            stream: true,
            onStream: (ev) => {
                if (ev.type === "text-delta") seen.push(ev.text);
            },
        });
        assert.ok(!failed.ok, "已产出后中途失败应返回 Err");
        assert.equal(calls, 1, "已产出后不得发起第二次 attempt");
        assert.equal(seen.length, 1, "onStream 只被驱动一次");
        assert.deepEqual(seen, ["半句"]);
    });

    it("T-RR-1b: 无产出仍可重试（闩锁不得掐死瞬时失败重试）", async () => {
        // 同时是「逐 attempt 复位」的行为证据：第二次 attempt 的 emit 必须照常转发。
        let calls = 0;
        const seen: string[] = [];
        const adapter: LlmProtocolAdapter = {
            kind: "openai",
            listModels: async () => ({ models: [] }),
            chat: async (req) => {
                calls += 1;
                if (calls === 1) {
                    throw new Error("ECONNRESET"); // 不 emit
                }
                req.onStream?.({ type: "text-delta", text: "ok" });
                return { assistantText: "ok", blocks: [{ type: "text", text: "ok" }], raw: {} };
            },
        };
        installStubs(adapter, { maxRetries: 3, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 } as ModelRetryPolicy);
        const svc = new DefaultModelRequestService();

        const out = unwrap(await svc.request(SAVED_MODEL_ID, "hello", { ...stubOptions(),
            stream: true,
            onStream: (ev) => {
                if (ev.type === "text-delta") seen.push(ev.text);
            },
        }));
        assert.equal(calls, 2);
        assert.equal(out.assistantText, "ok");
        assert.deepEqual(seen, ["ok"]);
    });

    it("T-RR-1c: 已产出的 idle 超时仍不重试（两条路径并存、归因不漂移）", async () => {
        // 证明 §修法 5：闩锁与 PROVIDER_STREAM_TIMEOUT details.phase 分级**并存**而非互相顶掉。
        // 若实现把 `:78-80` 改写成「先看闩锁再判 phase」，这条的失败归因会变得不可分辨。
        let calls = 0;
        const seen: string[] = [];
        const adapter: LlmProtocolAdapter = {
            kind: "openai",
            listModels: async () => ({ models: [] }),
            chat: async (req) => {
                calls += 1;
                req.onStream?.({ type: "text-delta", text: "半句" });
                throw new AppError("PROVIDER_STREAM_TIMEOUT", {phase: "idle", timeoutMs: 90_000, detail: "LLM stream idle for 90000ms after the last chunk"});
            },
        };
        installStubs(adapter, { maxRetries: 3, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 } as ModelRetryPolicy);
        const svc = new DefaultModelRequestService();

        // 已产出的 idle 超时沿 Err 返回（不再 reject），归因不漂移。
        const failed = await svc.request(SAVED_MODEL_ID, "hello", { ...stubOptions(),
            stream: true,
            onStream: (ev) => {
                if (ev.type === "text-delta") seen.push(ev.text);
            },
        });
        assert.ok(!failed.ok, "已产出的 idle 超时应返回 Err");
        assert.ok(AppErrorOps.is(failed.error, "PROVIDER_STREAM_TIMEOUT") && failed.error.details?.phase === "idle");
        assert.equal(calls, 1);
        assert.equal(seen.length, 1);
    });

    it("T-RR-1d: 只收到 usage/done 后断流仍可重试（黑洞不得被闩锁误判成已产出）", async () => {
        // usage / done 不承载可见输出 ⇒ 不置闩。若把它们也算「已产出」，
        // 「只收到一个 usage 就断流」的黑洞会被彻底不重试——反向 bug。
        let calls = 0;
        const adapter: LlmProtocolAdapter = {
            kind: "openai",
            listModels: async () => ({ models: [] }),
            chat: async (req) => {
                calls += 1;
                if (calls === 1) {
                    req.onStream?.({
                        type: "usage",
                        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
                    });
                    req.onStream?.({
                        type: "done",
                        result: {
                            assistantText: "",
                            blocks: [],
                            raw: {},
                        },
                    });
                    throw new Error("ECONNRESET");
                }
                return { assistantText: "ok", blocks: [{ type: "text", text: "ok" }], raw: {} };
            },
        };
        installStubs(adapter, { maxRetries: 3, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 } as ModelRetryPolicy);
        const svc = new DefaultModelRequestService();

        const out = unwrap(await svc.request(SAVED_MODEL_ID, "hello", { ...stubOptions(),
            stream: true,
            onStream: () => undefined,
        }));
        assert.equal(calls, 2);
        assert.equal(out.assistantText, "ok");
    });
});
