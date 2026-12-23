import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  freshCore, registerInternalRow  } from "../helpers/fresh-core.js";
import {  DefaultModelRequestService  } from "../../src/internal/domain/manager/model/model-request.manager.js";
import {  Model  } from "../../src/api/model/provider/model.js";
import {  LlmProvider  } from "../../src/api/model/provider/provider.js";
import {  ModelDefaultSettingsFactory  } from "../../src/internal/domain/component/model/model-default-settings.factory.js";
import {  AppError, AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import { Cancelled, Completed, Failed, type Outcome } from "../../src/api/common/errors/outcome.js";
import { Result } from "../../src/api/common/errors/result.js";
import type { InFlightRequest } from "../../src/api/common/cancel/in-flight-request.js";
import type { LlmChatRequest, LlmChatResult } from "../../src/api/model/llm/index.js";
import type { ChatMessageData } from "../../src/api/model/message/message.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

const savedModelId = "saved-model";

function msg(text = "hello"): ChatMessageData {
    return {
        id: "m1",
        sessionId: "s1",
        seq: 0,
        role: "user",
        content: { blocks: [{ type: "text", text }] },
        provider: null,
        raw: null,
        createdAtMs: 0,
        hidden: false,
    };
}

const okResult: LlmChatResult = { assistantText: "ok", blocks: [{ type: "text", text: "ok" }] };
const completed = (result: LlmChatResult = okResult): InFlightRequest<LlmChatResult> => ({
    result: Promise.resolve(new Completed(result)),
    abort: () => {},
});
const failed = (error: AppError): InFlightRequest<LlmChatResult> => ({
    result: Promise.resolve(new Failed(error)),
    abort: () => {},
});

function setup(handler: (req: LlmChatRequest, callIndex: number) => InFlightRequest<LlmChatResult>) {
    freshCore({} as TdbcConnection);
    const provider = new LlmProvider("openai", "https://api.example.com/v1", "test", {}, {});
    const model = new Model(savedModelId, provider.id, "gpt-4o", "gpt-4o", ModelDefaultSettingsFactory.of("gpt-4o"), true, 0, 0);
    let calls = 0;
    registerInternalRow("modelManager", {
        queryById: async (id: string) => Result.ok(id === model.id ? model : null),
    } as never);
    registerInternalRow("providerRepository", {
        queryById: async () => Result.ok(provider),
    } as never);
    registerInternalRow("providerManager", {
        queryApiKeyByProvider: async () => Result.ok("key"),
    } as never);
    registerInternalRow("llmProtocolManager", {
        chat: (_kind: string, req: LlmChatRequest) => {
            calls += 1;
            return handler(req, calls);
        },
    } as never);
    return {
        service: new DefaultModelRequestService(),
        get calls() {
            return calls;
        },
    };
}

describe("DefaultModelRequestService retry", () => {
    it("retries transient HTTP 500 failures then succeeds (2 retries max)", async () => {
        const harness = setup((_req, call) => {
            if (call < 3) {
                return failed(new AppError("PROVIDER_HTTP_ERROR", { detail: "HTTP 500: upstream" }));
            }
            return completed();
        });
        const outcome = await harness.service.request({ savedModelId, messages: [msg()] }).result;
        assert.equal(outcome.kind, "completed");
        assert.equal(harness.calls, 3);
    });

    it("stops after max retries (3 attempts total) and returns the last failure", async () => {
        const harness = setup(() => failed(new AppError("PROVIDER_HTTP_ERROR", { detail: "HTTP 500: upstream" })));
        const outcome = await harness.service.request({ savedModelId, messages: [msg()] }).result;
        assert.equal(outcome.kind, "failed");
        if (outcome.kind === "failed") {
            assert.ok(AppErrorOps.is(outcome.error, "PROVIDER_HTTP_ERROR"));
        }
        assert.equal(harness.calls, 3, "1 次主请求 + 2 次重试");
    });

    it("retries on 429 then succeeds", async () => {
        const harness = setup((_req, call) => {
            if (call === 1) {
                return failed(new AppError("PROVIDER_HTTP_ERROR", { detail: "HTTP 429: rate limited" }));
            }
            return completed();
        });
        const outcome = await harness.service.request({ savedModelId, messages: [msg()] }).result;
        assert.equal(outcome.kind, "completed");
        assert.equal(harness.calls, 2);
    });

    it("does not retry HTTP 400", async () => {
        const harness = setup(() => failed(new AppError("PROVIDER_HTTP_ERROR", { detail: "HTTP 400: bad request" })));
        const outcome = await harness.service.request({ savedModelId, messages: [msg()] }).result;
        assert.equal(outcome.kind, "failed");
        assert.equal(harness.calls, 1);
    });

    it("retries non-provider errors", async () => {
        const harness = setup((_req, call) => {
            if (call < 3) {
                return failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "ECONNRESET" }));
            }
            return completed();
        });
        const outcome = await harness.service.request({ savedModelId, messages: [msg()] }).result;
        assert.equal(outcome.kind, "completed");
        assert.equal(harness.calls, 3);
    });

    it("does not retry abort-like failure", async () => {
        const harness = setup(() => failed(new AppError("PROVIDER_HTTP_ERROR", { detail: "Request aborted" })));
        const outcome = await harness.service.request({ savedModelId, messages: [msg()] }).result;
        assert.equal(outcome.kind, "failed");
        assert.equal(harness.calls, 1);
    });

    it("first-chunk stream timeout is retryable; idle stream timeout is not", async () => {
        const firstChunk = setup((_req, call) => {
            if (call < 3) {
                return failed(new AppError("PROVIDER_STREAM_TIMEOUT", { phase: "first-chunk", detail: "timed out waiting for the first chunk" }));
            }
            return completed();
        });
        const firstOutcome = await firstChunk.service.request({ savedModelId, messages: [msg()] }).result;
        assert.equal(firstOutcome.kind, "completed");
        assert.equal(firstChunk.calls, 3);

        const idle = setup(() => failed(new AppError("PROVIDER_STREAM_TIMEOUT", { phase: "idle", detail: "stream idle" })));
        const idleOutcome = await idle.service.request({ savedModelId, messages: [msg()] }).result;
        assert.equal(idleOutcome.kind, "failed");
        if (idleOutcome.kind === "failed") {
            assert.ok(AppErrorOps.is(idleOutcome.error, "PROVIDER_STREAM_TIMEOUT"));
            assert.equal(idleOutcome.error.details?.phase, "idle");
        }
        assert.equal(idle.calls, 1);
    });

    it("does not retry once visible output was emitted in that attempt", async () => {
        const harness = setup((req) => {
            req.onStream?.({ type: "CHAT:TEXT_DELTA", text: "半句" });
            return failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "ECONNRESET" }));
        });
        const seen: string[] = [];
        const outcome = await harness.service.request({
            savedModelId,
            messages: [msg()],
            stream: true,
            onStream: (ev) => {
                if (ev.type === "CHAT:TEXT_DELTA") seen.push(ev.text);
            },
        }).result;
        assert.equal(outcome.kind, "failed");
        assert.equal(harness.calls, 1);
        assert.deepEqual(seen, ["半句"]);
    });

    it("usage-only events do not count as visible output and still retry", async () => {
        const harness = setup((req, call) => {
            if (call === 1) {
                req.onStream?.({
                    type: "CHAT:USAGE",
                    usage: { promptTokens: 10, completionTokens: 0, totalTokens: 10 },
                });
                return failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "ECONNRESET" }));
            }
            return completed();
        });
        const outcome = await harness.service.request({
            savedModelId,
            messages: [msg()],
            stream: true,
            onStream: () => {},
        }).result;
        assert.equal(outcome.kind, "completed");
        assert.equal(harness.calls, 2);
    });

    it("aborted before sending cancels without starting an attempt or retrying", async () => {
        const harness = setup(() => completed());
        const request = harness.service.request({ savedModelId, messages: [msg()] });
        request.abort();
        const outcome = await request.result;
        assert.equal(outcome.kind, "cancelled");
        assert.equal(harness.calls, 0);
    });

    it("abort while in-flight cancels that attempt and does not retry", async () => {
        let aborts = 0;
        let notifyChat: (() => void) | undefined;
        const chatCalled = new Promise<void>((resolve) => {
            notifyChat = resolve;
        });
        let settleChild: ((outcome: Outcome<LlmChatResult>) => void) | undefined;
        const childResult = new Promise<Outcome<LlmChatResult>>((resolve) => {
            settleChild = resolve;
        });
        const harness = setup(() => {
            notifyChat?.();
            return {
                result: childResult,
                abort: () => {
                    aborts += 1;
                    settleChild?.(new Cancelled("user-stop"));
                },
            };
        });
        const request = harness.service.request({ savedModelId, messages: [msg()] });
        await chatCalled;
        request.abort();
        const outcome = await request.result;
        assert.equal(outcome.kind, "cancelled");
        assert.equal(harness.calls, 1);
        assert.ok(aborts >= 1, "正在进行的子请求被终止");
    });

    it("abort during retry backoff cancels without another attempt", async () => {
        let notifyChat: (() => void) | undefined;
        const chatCalled = new Promise<void>((resolve) => {
            notifyChat = resolve;
        });
        const harness = setup(() => {
            notifyChat?.();
            return failed(new AppError("PROVIDER_HTTP_ERROR", { detail: "HTTP 500: upstream" }));
        });
        const request = harness.service.request({ savedModelId, messages: [msg()] });
        await chatCalled;
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
        request.abort();
        const outcome = await request.result;
        assert.equal(outcome.kind, "cancelled");
        assert.equal(harness.calls, 1);
    });

    it("retry delays grow exponentially with bounded jitter and stay under the cap", async () => {
        const delays: number[] = [];
        const realSetTimeout = globalThis.setTimeout;
        const realRandom = Math.random;
        Math.random = () => 1;
        globalThis.setTimeout = ((fn: (...args: unknown[]) => void, ms?: number) => {
            if (typeof ms === "number") {
                delays.push(ms);
            }
            return realSetTimeout(() => fn(), 0);
        }) as typeof setTimeout;
        try {
            const harness = setup(() => failed(new AppError("PROVIDER_HTTP_ERROR", { detail: "HTTP 500: upstream" })));
            const outcome = await harness.service.request({ savedModelId, messages: [msg()] }).result;
            assert.equal(outcome.kind, "failed");
            assert.equal(harness.calls, 3);
            // 起始 200ms 指数翻倍 + 至高 20% 抖动：240、480；上限 2000ms 兜底。
            assert.deepEqual(delays, [240, 480]);
            assert.ok(delays.every((ms) => ms <= 2_000), "单次间隔不得超过 2000ms 上限");
        } finally {
            globalThis.setTimeout = realSetTimeout;
            Math.random = realRandom;
        }
    });
});
