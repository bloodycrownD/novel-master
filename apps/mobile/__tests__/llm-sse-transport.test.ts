/**
 * 传输本体三分支（fetch / XHR / RN 判定）行为——自 core 的
 * packages/core/test/infra/llm-protocol/llm-sse-transport.test.ts 照搬（driver-system
 * 整改：post 公共层与三分支落进本端 MobileTransport）。被测对象从
 * LlmSseTransport 改 MobileTransport（@/lib/driver/transport/mobile-transport），
 * 用例与断言逐字搬；与原文件仅三处 runner/形状差异：
 * ① node:test runner → jest（assert 保留逐字；mock.fn→jest.fn；mock.timers→jest
 *   假时钟；node:test 的 mock.calls[i].arguments[i] → jest 的 mock.calls[i][i]）；
 * ② post→postSse 更名、返回按 HttpTransport 端口收成 Promise<void>——原
 *   `result.status === 200` 断言的意图（成功收尾）由 await 兑现承载；
 * ③ TRANS-04 的 `shouldUseXhr()` 内部探针断言删除（新形态无此静态成员），
 *   RN 判定意图仍由「fetch 零调用 + XHR mock 投递」两条行为断言锁住。
 */

import assert from "node:assert/strict";
import {  AppErrorOps  } from "@novel-master/core/common";
import {  DEFAULT_TICK_MS  } from "@novel-master/core/common";
import { MobileTransport } from "@/lib/driver/transport/mobile-transport";

// 被测实例：postSse 三分支不经构造传入的 fetch（fetch 分支吃 params.fetchFn ??
// globalThis.fetch），构造位给一个必炸替身——万一用例误触 fetch 成员立即暴露。
const transport = new MobileTransport((() => {
    throw new Error("MobileTransport.fetch must not be used by postSse");
}) as unknown as typeof globalThis.fetch);

afterEach(() => {
    MobileTransport.resetShouldUseXhrCacheForTests();
    jest.useRealTimers();
});

describe("llm-sse-transport", () => {
    it("TRANS-01: fetch path delivers multiple onChunk calls", async () => {
        MobileTransport.setShouldUseXhrOverrideForTests(false);

        const ssePart1 = 'data: {"choices":[{"delta":{"content":"A"}}]}\n\n';
        const ssePart2 = 'data: {"choices":[{"delta":{"content":"B"}}]}\n\n';
        const encoder = new TextEncoder();

        const fetchFn = jest.fn(async () => {
            const body = new ReadableStream<Uint8Array>({
                start(controller) {
                    controller.enqueue(encoder.encode(ssePart1));
                    controller.enqueue(encoder.encode(ssePart2));
                    controller.close();
                },
            });
            return new Response(body, {
                status: 200,
                headers: { "Content-Type": "text/event-stream" },
            });
        });

        const chunks: string[] = [];
        await transport.postSse({ url: "https://api.example.com/v1/chat/completions", init: { method: "POST", headers: { Authorization: "Bearer sk-test" }, body: "{}" }, onChunk: (chunk) => chunks.push(chunk), fetchFn: fetchFn as typeof fetch });

        assert.equal(chunks.length, 2);
        assert.ok(chunks[0]!.includes('"content":"A"'));
        assert.ok(chunks[1]!.includes('"content":"B"'));
    });

    it("TRANS-02: XHR onprogress delivers incremental chunks", async () => {
        jest.useFakeTimers();
        MobileTransport.setShouldUseXhrOverrideForTests(true);

        type XhrInstance = {
            open: jest.Mock;
            setRequestHeader: jest.Mock;
            send: jest.Mock;
            onprogress: (() => void) | null;
            onload: (() => void) | null;
            onerror: (() => void) | null;
            responseText: string;
            status: number;
            getResponseHeader: (name: string) => string | null;
        };

        let lastXhr: XhrInstance | undefined;

        class MockXMLHttpRequest {
            open = jest.fn();
            setRequestHeader = jest.fn();
            send = jest.fn(() => {
                lastXhr!.responseText = 'data: {"x":1}\n\n';
                lastXhr!.onprogress?.();
                jest.advanceTimersByTime(DEFAULT_TICK_MS);
                lastXhr!.responseText += 'data: {"x":2}\n\n';
                lastXhr!.onprogress?.();
                jest.advanceTimersByTime(DEFAULT_TICK_MS);
                lastXhr!.status = 200;
                lastXhr!.onload?.();
            });
            onprogress: (() => void) | null = null;
            onload: (() => void) | null = null;
            onerror: (() => void) | null = null;
            responseText = "";
            status = 0;
            getResponseHeader = jest.fn(() => "text/event-stream");

            constructor() {
                lastXhr = this;
            }
        }

        const origXhr = globalThis.XMLHttpRequest;
        (globalThis as { XMLHttpRequest: typeof XMLHttpRequest }).XMLHttpRequest =
            MockXMLHttpRequest as unknown as typeof XMLHttpRequest;

        try {
            const chunks: string[] = [];
            const promise = transport.postSse({ url: "https://api.example.com/v1/chat/completions", init: { method: "POST", headers: { Authorization: "Bearer sk-test" }, body: "{}" }, onChunk: (chunk) => chunks.push(chunk) });
            await promise;

            assert.equal(chunks.length, 2);
            assert.ok(chunks[0]!.includes('"x":1'));
            assert.ok(chunks[1]!.includes('"x":2'));
            assert.equal(lastXhr!.open.mock.calls[0]?.[0], "POST");
        } finally {
            (globalThis as { XMLHttpRequest: typeof XMLHttpRequest }).XMLHttpRequest =
                origXhr;
        }
    });

    it("U-04: burst onprogress throttles onChunk and onload preserves full text", async () => {
        jest.useFakeTimers();
        MobileTransport.setShouldUseXhrOverrideForTests(true);

        const burst = "x".repeat(100 * 1024);

        class MockXMLHttpRequest {
            open = jest.fn();
            setRequestHeader = jest.fn();
            send = jest.fn(function (this: MockXMLHttpRequest) {
                this.responseText = burst;
                this.onprogress?.();
                for (let i = 0; i < 10; i++) {
                    jest.advanceTimersByTime(DEFAULT_TICK_MS);
                }
                this.status = 200;
                this.onload?.();
            });
            onprogress: (() => void) | null = null;
            onload: (() => void) | null = null;
            onerror: (() => void) | null = null;
            responseText = "";
            status = 0;
            getResponseHeader = jest.fn(() => "text/event-stream");
        }

        const origXhr = globalThis.XMLHttpRequest;
        (globalThis as { XMLHttpRequest: typeof XMLHttpRequest }).XMLHttpRequest =
            MockXMLHttpRequest as unknown as typeof XMLHttpRequest;

        try {
            const chunks: string[] = [];
            await transport.postSse({ url: "https://api.example.com/v1/chat/completions", init: { method: "POST", body: "{}" }, onChunk: (chunk) => chunks.push(chunk) });

            assert.ok(chunks.length < burst.length);
            assert.equal(chunks.join(""), burst);
        } finally {
            (globalThis as { XMLHttpRequest: typeof XMLHttpRequest }).XMLHttpRequest =
                origXhr;
        }
    });

    it("U-05: onload-only delivery emits full responseText", async () => {
        MobileTransport.setShouldUseXhrOverrideForTests(true);

        const fullText = 'data: {"done":true}\n\n';

        class MockXMLHttpRequest {
            open = jest.fn();
            setRequestHeader = jest.fn();
            send = jest.fn(function (this: MockXMLHttpRequest) {
                this.responseText = fullText;
                this.status = 200;
                this.onload?.();
            });
            onprogress: (() => void) | null = null;
            onload: (() => void) | null = null;
            onerror: (() => void) | null = null;
            responseText = "";
            status = 0;
            getResponseHeader = jest.fn(() => "text/event-stream");
        }

        const origXhr = globalThis.XMLHttpRequest;
        (globalThis as { XMLHttpRequest: typeof XMLHttpRequest }).XMLHttpRequest =
            MockXMLHttpRequest as unknown as typeof XMLHttpRequest;

        try {
            const chunks: string[] = [];
            await transport.postSse({ url: "https://api.example.com/v1/chat/completions", init: { method: "POST", body: "{}" }, onChunk: (chunk) => chunks.push(chunk) });

            assert.equal(chunks.join(""), fullText);
        } finally {
            (globalThis as { XMLHttpRequest: typeof XMLHttpRequest }).XMLHttpRequest =
                origXhr;
        }
    });

    it("U-08: signal.abort before or during XHR rejects with ProviderError", async () => {
        jest.useFakeTimers();
        MobileTransport.setShouldUseXhrOverrideForTests(true);

        type XhrInstance = {
            abort: jest.Mock;
            send: jest.Mock;
            onabort: (() => void) | null;
        };

        let lastXhr: XhrInstance | undefined;

        class MockXMLHttpRequest {
            open = jest.fn();
            setRequestHeader = jest.fn();
            abort = jest.fn(function (this: MockXMLHttpRequest) {
                this.onabort?.();
            });
            send = jest.fn(function (this: MockXMLHttpRequest) {
                // Leave request in-flight until aborted.
            });
            onprogress: (() => void) | null = null;
            onload: (() => void) | null = null;
            onerror: (() => void) | null = null;
            onabort: (() => void) | null = null;
            responseText = "";
            status = 0;
            getResponseHeader = jest.fn(() => "text/event-stream");

            constructor() {
                lastXhr = this;
            }
        }

        const origXhr = globalThis.XMLHttpRequest;
        (globalThis as { XMLHttpRequest: typeof XMLHttpRequest }).XMLHttpRequest =
            MockXMLHttpRequest as unknown as typeof XMLHttpRequest;

        try {
            const preAborted = new AbortController();
            preAborted.abort();
            await assert.rejects(
                () =>
                    transport.postSse({ url: "https://api.example.com/v1/chat/completions", init: { method: "POST", body: "{}" }, onChunk: () => {}, providerId: "test-provider", signal: preAborted.signal }),
                (err: unknown) => {
                    assert.ok(AppErrorOps.is(err, "PROVIDER_HTTP_ERROR"));
                    assert.match(String(err.message), /Request aborted/);
                    return true;
                },
            );

            const controller = new AbortController();
            const promise = transport.postSse({ url: "https://api.example.com/v1/chat/completions", init: { method: "POST", body: "{}" }, onChunk: () => {}, providerId: "test-provider", signal: controller.signal });

            controller.abort();

            await assert.rejects(
                promise,
                (err: unknown) => {
                    assert.ok(AppErrorOps.is(err, "PROVIDER_HTTP_ERROR"));
                    assert.match(String(err.message), /Request aborted/);
                    return true;
                },
            );

            assert.equal(lastXhr!.abort.mock.calls.length, 1);
            assert.equal(lastXhr!.send.mock.calls.length, 1);
        } finally {
            (globalThis as { XMLHttpRequest: typeof XMLHttpRequest }).XMLHttpRequest =
                origXhr;
        }
    });

    it("U-06: no stall abort after long idle without onprogress", async () => {
        jest.useFakeTimers();
        MobileTransport.setShouldUseXhrOverrideForTests(true);

        type XhrInstance = {
            abort: jest.Mock;
            onload: (() => void) | null;
            responseText: string;
            status: number;
            getResponseHeader: (name: string) => string | null;
        };

        let lastXhr: XhrInstance | undefined;

        class MockXMLHttpRequest {
            open = jest.fn();
            setRequestHeader = jest.fn();
            abort = jest.fn();
            send = jest.fn(() => {
                // Simulate extended thinking silence: no onprogress for 120s.
            });
            onprogress: (() => void) | null = null;
            onload: (() => void) | null = null;
            onerror: (() => void) | null = null;
            onabort: (() => void) | null = null;
            responseText = "";
            status = 0;
            getResponseHeader = jest.fn(() => "text/event-stream");

            constructor() {
                lastXhr = this;
            }
        }

        const origXhr = globalThis.XMLHttpRequest;
        (globalThis as { XMLHttpRequest: typeof XMLHttpRequest }).XMLHttpRequest =
            MockXMLHttpRequest as unknown as typeof XMLHttpRequest;

        try {
            const chunks: string[] = [];
            const promise = transport.postSse({ url: "https://api.example.com/v1/chat/completions", init: { method: "POST", body: "{}" }, onChunk: (chunk) => chunks.push(chunk) });

            // Advance past the old v1.0.2 90s stall window; transport must not auto-abort.
            jest.advanceTimersByTime(120_000);
            assert.equal(lastXhr!.abort.mock.calls.length, 0);

            lastXhr!.responseText = "data: late\n\n";
            lastXhr!.status = 200;
            lastXhr!.onload?.();

            await promise;
            assert.equal(chunks.join(""), "data: late\n\n");
        } finally {
            (globalThis as { XMLHttpRequest: typeof XMLHttpRequest }).XMLHttpRequest =
                origXhr;
        }
    });

    it("TRANS-03b: XHR HTTP 401 throws ProviderError", async () => {
        MobileTransport.setShouldUseXhrOverrideForTests(true);

        class MockXMLHttpRequest {
            open = jest.fn();
            setRequestHeader = jest.fn();
            send = jest.fn(function (this: MockXMLHttpRequest) {
                this.responseText = "Unauthorized";
                this.status = 401;
                this.onload?.();
            });
            onprogress: (() => void) | null = null;
            onload: (() => void) | null = null;
            onerror: (() => void) | null = null;
            responseText = "";
            status = 0;
            getResponseHeader = jest.fn(() => "application/json");
        }

        const origXhr = globalThis.XMLHttpRequest;
        (globalThis as { XMLHttpRequest: typeof XMLHttpRequest }).XMLHttpRequest =
            MockXMLHttpRequest as unknown as typeof XMLHttpRequest;

        try {
            await assert.rejects(
                () =>
                    transport.postSse({ url: "https://api.example.com/v1/chat/completions", init: { method: "POST", body: "{}" }, onChunk: () => {}, providerId: "openai-test" }),
                (err: unknown) => {
                    assert.ok(AppErrorOps.is(err, "PROVIDER_HTTP_ERROR"));
                    assert.match(String(err.message), /401/);
                    return true;
                },
            );
        } finally {
            (globalThis as { XMLHttpRequest: typeof XMLHttpRequest }).XMLHttpRequest =
                origXhr;
        }
    });

    it("TRANS-03: HTTP 401 throws ProviderError", async () => {
        MobileTransport.setShouldUseXhrOverrideForTests(false);

        const fetchFn = jest.fn(async () => {
            return new Response("Unauthorized", { status: 401 });
        });

        await assert.rejects(
            () =>
                transport.postSse({ url: "https://api.example.com/v1/chat/completions", init: { method: "POST", body: "{}" }, onChunk: () => {}, providerId: "openai-test", fetchFn: fetchFn as typeof fetch }),
            (err: unknown) => {
                assert.ok(AppErrorOps.is(err, "PROVIDER_HTTP_ERROR"));
                assert.match(String(err.message), /401/);
                return true;
            },
        );
    });

    it("TRANS-04: React Native navigator uses XHR not fetch", async () => {
        const origNav = globalThis.navigator;
        const origXhr = globalThis.XMLHttpRequest;

        class MockXMLHttpRequest {
            open = jest.fn();
            setRequestHeader = jest.fn();
            send = jest.fn(function (this: MockXMLHttpRequest) {
                this.responseText = "data: ok\n\n";
                this.status = 200;
                this.onload?.();
            });
            onprogress: (() => void) | null = null;
            onload: (() => void) | null = null;
            onerror: (() => void) | null = null;
            responseText = "";
            status = 0;
            getResponseHeader = jest.fn(() => "text/event-stream");
        }

        Object.defineProperty(globalThis, "navigator", {
            value: { product: "ReactNative" },
            configurable: true,
            writable: true,
        });
        (globalThis as { XMLHttpRequest: typeof XMLHttpRequest }).XMLHttpRequest =
            MockXMLHttpRequest as unknown as typeof XMLHttpRequest;

        MobileTransport.resetShouldUseXhrCacheForTests();

        const fetchFn = jest.fn(async () => {
            throw new Error("fetch must not be called on React Native");
        });

        try {
            const chunks: string[] = [];
            await transport.postSse({ url: "https://api.example.com/v1/chat/completions", init: { method: "POST", body: "{}" }, onChunk: (chunk) => chunks.push(chunk), fetchFn: fetchFn as typeof fetch });

            assert.equal(fetchFn.mock.calls.length, 0);
            assert.equal(chunks.length, 1);
            assert.ok(chunks[0]!.includes("ok"));
        } finally {
            if (origNav === undefined) {
                Reflect.deleteProperty(globalThis, "navigator");
            } else {
                Object.defineProperty(globalThis, "navigator", {
                    value: origNav,
                    configurable: true,
                    writable: true,
                });
            }
            (globalThis as { XMLHttpRequest: typeof XMLHttpRequest }).XMLHttpRequest =
                origXhr;
            MobileTransport.resetShouldUseXhrCacheForTests();
        }
    });

    it("fetch path throws when response body is null", async () => {
        MobileTransport.setShouldUseXhrOverrideForTests(false);

        const fetchFn = jest.fn(async () => {
            return new Response(null, {
                status: 200,
                headers: { "Content-Type": "text/event-stream" },
            });
        });

        await assert.rejects(
            () =>
                transport.postSse({ url: "https://api.example.com/v1/chat/completions", init: { method: "POST", body: "{}" }, onChunk: () => {}, fetchFn: fetchFn as typeof fetch }),
            (err: unknown) => {
                assert.ok(AppErrorOps.is(err, "PROVIDER_HTTP_ERROR"));
                assert.match(String(err.message), /does not support fetch stream bodies/);
                return true;
            },
        );
    });
});
