/**
 * SseTransport port 三分支择优与 native 分支时序/错误映射测试
 * （spec llm-stream-native §3/§7；T-N2/T-N3）。
 *
 * - T-N3: 三分支逐请求择优 registered native > XHR > fetch；测试强制位
 *   `setSseTransportOverrideForTests`；`Connection: close` 条件化——native
 *   分支不设（init 原样透传），注销 native 回落 XHR 时保留；整调用预算不再
 *   下发（postOptions 不含 `wholeCallTimeoutMs`，流式无任何自动超时）。
 * - T-N2: transport 超时错误（native LlmSseError(kind:"timeout") 经 wrapper
 *   转换的两种契约形态）映射 PROVIDER_STREAM_TIMEOUT 分级——0 数据 →
 *   first-chunk（可重试）；已投数据 → idle（不自动重试）；错误不再携带
 *   timeoutMs，文案只描述现象与来源（整调用预算已移除）。
 * - native 分支时序（公共层上移后与 XHR/fetch 同一套语义）：流中长静默不
 *   自动超时（空闲看门狗已退役——产品拍板流式不设固定空闲限制）、JS 侧不开
 *   whole-call 定时器（首字黑洞的收敛来源是 transport 超时错误，如旧版安装包
 *   的 Kotlin 默认 600s）、用户取消 AbortError 原样上抛与 isRequestAborted
 *   判据链路兼容。
 *
 * @module test/infra/llm-protocol/llm-sse-transport-port
 */

import assert from "node:assert/strict";
import {  describe, it, mock, afterEach  } from "node:test";
import {  LlmSseTransport, type SseByteHandler, type SseTransport  } from "../../../src/internal/infra/llm-protocol/logic/llm-sse-transport.js";
import {  STREAM_IDLE_TIMEOUT_MS  } from "../../../src/internal/infra/llm-protocol/logic/stream-watchdog.js";
import {  AppErrorOps  } from "../../../src/api/common/errors/app-error.js";
import {  RequestAbort  } from "../../../src/internal/infra/llm-protocol/logic/request-abort.js";

const SSE_URL = "https://api.example.com/v1/chat/completions";

/** 原 SSE_WHOLE_CALL_TIMEOUT_MS 的数值（常量已随整调用预算删除）：仅作
 * 「推进超过原 600s 预算」的假时钟步进基准，不再断言任何行为绑定它。 */
const REMOVED_WHOLE_CALL_BUDGET_MS = 600_000;

/** Mock XHR：send 后挂起等待外部驱动（onprogress/onload/abort/ontimeout）。 */
class HangingXhr {
    open = mock.fn();
    setRequestHeader = mock.fn();
    abort = mock.fn(function (this: HangingXhr) {
        // 模拟真实 XHR：abort 同步回调 onabort
        this.onabort?.();
    });
    send = mock.fn(function (this: HangingXhr) {
        // 挂起：无任何响应，直到测试手动驱动或超时
    });
    onprogress: (() => void) | null = null;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onabort: (() => void) | null = null;
    ontimeout: (() => void) | null = null;
    responseText = "";
    status = 0;
    timeout = 0;
    getResponseHeader = mock.fn(() => "text/event-stream");
}

function installXhr(): HangingXhr[] {
    const instances: HangingXhr[] = [];
    const Ctor = class extends HangingXhr {
        constructor() {
            super();
            instances.push(this);
        }
    };
    const origXhr = globalThis.XMLHttpRequest;
    (globalThis as { XMLHttpRequest: unknown }).XMLHttpRequest = Ctor;
    (globalThis as { __origXhr?: unknown }).__origXhr = origXhr;
    return instances;
}

function uninstallXhr(): void {
    const g = globalThis as { XMLHttpRequest?: unknown; __origXhr?: unknown };
    if ("__origXhr" in g) {
        if (g.__origXhr === undefined) {
            delete g.XMLHttpRequest;
        } else {
            g.XMLHttpRequest = g.__origXhr;
        }
        delete g.__origXhr;
    }
}

interface FakeTransportCall {
    url: string;
    init: RequestInit;
    opts?: {
        providerId?: string;
        signal?: AbortSignal;
        logTag?: string;
        wholeCallTimeoutMs?: number;
    };
}

/**
 * 可手动驱动的假 transport：`post` 记录入参并挂起，测试侧经
 * emit/resolve/reject 驱动（native wrapper 的 requestId 匹配 + 事件回调
 * 形态由此收敛为最简）。
 */
function createHangingTransport(): {
    transport: SseTransport;
    calls: FakeTransportCall[];
    emit(text: string): void;
    resolve(value: { status: number; contentType: string | null }): void;
    reject(error: unknown): void;
} {
    const calls: FakeTransportCall[] = [];
    let onChunk: SseByteHandler | null = null;
    let settleResolve:
        | ((value: { status: number; contentType: string | null }) => void)
        | null = null;
    let settleReject: ((error: unknown) => void) | null = null;
    const transport: SseTransport = {
        post(url, init, chunkSink, opts) {
            calls.push({ url, init, opts });
            onChunk = chunkSink;
            return new Promise((resolve, reject) => {
                settleResolve = resolve;
                settleReject = reject;
            });
        },
    };
    return {
        transport,
        calls,
        emit: (text) => {
            onChunk?.(text);
        },
        resolve: (value) => {
            settleResolve?.(value);
        },
        reject: (error) => {
            settleReject?.(error);
        },
    };
}

/** 契约形态之一：name 标记的超时错误（wrapper 推荐）。 */
function nameTimeoutError(): Error {
    const err = new Error("LlmSseError: callTimeout elapsed");
    err.name = "LlmSseTimeoutError";
    return err;
}

/** 契约形态之二：携带 kind 字段的超时错误（对齐 native LlmSseError 事件面）。 */
function kindTimeoutError(): Error {
    return Object.assign(new Error("LlmSseError: read timeout"), {
        kind: "timeout",
    });
}

afterEach(() => {
    LlmSseTransport.resetShouldUseXhrCacheForTests();
    LlmSseTransport.register(undefined);
    mock.timers.reset();
    uninstallXhr();
});

/** 等待微任务/nextTick 链排空（分支装配与 transport post 回调需要跑完）。 */
async function settleAsync(): Promise<void> {
    await new Promise<void>((resolve) => {
        process.nextTick(() => {
            process.nextTick(resolve);
        });
    });
}

describe("T-N3: 三分支逐请求择优（registered native > XHR > fetch）", () => {
    it("native 注册时优先于 XHR：transport 被调用，XHR 构造器零实例化", async () => {
        const instances = installXhr();
        LlmSseTransport.setShouldUseXhrOverrideForTests(true);
        const fake = createHangingTransport();
        LlmSseTransport.register(fake.transport);

        const chunks: string[] = [];
        const promise = LlmSseTransport.post({ url: SSE_URL, init: { method: "POST", headers: { Authorization: "Bearer k" }, body: "{}" }, onChunk: (chunk) => chunks.push(chunk) });
        await settleAsync();
        fake.emit('data: {"x":1}\n\n');
        fake.resolve({ status: 200, contentType: "text/event-stream" });

        const result = await promise;
        assert.equal(result.status, 200);
        assert.equal(chunks.join(""), 'data: {"x":1}\n\n');
        assert.equal(fake.calls.length, 1, "registered transport 承载请求");
        assert.equal(fake.calls[0]!.url, SSE_URL);
        // C-orch-1 反转（2026-11-29 整调用预算移除）：core 不向 native transport
        // 下发预算——postOptions 不含 wholeCallTimeoutMs 字段，wrapper/Kotlin 侧
        // 自身也不设 callTimeout（流式无任何自动超时）。
        const opts = fake.calls[0]!.opts;
        assert.ok(opts != null, "post 应向 transport 传 opts");
        assert.equal(
            "wholeCallTimeoutMs" in opts,
            false,
            "core 不再向 native transport 下发整调用预算",
        );
        assert.equal(
            instances.length,
            0,
            "registered native 优先于 XHR，XHR 不实例化",
        );
    });

    it("未注册时 RN 平台走 XHR 不走 fetchFn（XHR > fetch）", async () => {
        mock.timers.enable();
        const instances = installXhr();
        LlmSseTransport.setShouldUseXhrOverrideForTests(true);

        const fetchFn = mock.fn(async () => {
            throw new Error("fetch must not be called when XHR selected");
        });

        const promise = LlmSseTransport.post({ url: SSE_URL, init: { method: "POST", body: "{}" }, onChunk: () => {}, fetchFn: fetchFn as unknown as typeof fetch });
        await settleAsync();

        assert.equal(instances.length, 1, "未注册 native 时回落 XHR");
        assert.equal(fetchFn.mock.calls.length, 0);

        instances[0]!.status = 200;
        instances[0]!.onload?.();
        const result = await promise;
        assert.equal(result.status, 200);
    });

    it("未注册且非 RN 平台走 fetchFn（fetch 兜底，零变化）", async () => {
        LlmSseTransport.setShouldUseXhrOverrideForTests(false);

        const fetchFn = mock.fn(async () => {
            const body = new ReadableStream<Uint8Array>({
                start(controller) {
                    controller.enqueue(new TextEncoder().encode('data: {"x":1}\n\n'));
                    controller.close();
                },
            });
            return new Response(body, {
                status: 200,
                headers: { "Content-Type": "text/event-stream" },
            });
        });

        const result = await LlmSseTransport.post({ url: SSE_URL, init: { method: "POST", body: "{}" }, onChunk: () => {}, fetchFn: fetchFn as unknown as typeof fetch });
        assert.equal(result.status, 200);
        assert.equal(fetchFn.mock.calls.length, 1, "fetch 兜底分支被选中");
    });

    it("测试强制位优先于真实注册位，清除后回到真实注册位", async () => {
        const real = createHangingTransport();
        const override = createHangingTransport();
        LlmSseTransport.register(real.transport);

        LlmSseTransport.setOverrideForTests(override.transport);
        const first = LlmSseTransport.post({ url: SSE_URL, init: { method: "POST", body: "{}" }, onChunk: () => {} });
        await settleAsync();
        override.resolve({ status: 200, contentType: "text/event-stream" });
        await first;
        assert.equal(override.calls.length, 1, "强制位生效");
        assert.equal(real.calls.length, 0, "真实注册位被强制位遮蔽");

        LlmSseTransport.setOverrideForTests(undefined);
        const second = LlmSseTransport.post({ url: SSE_URL, init: { method: "POST", body: "{}" }, onChunk: () => {} });
        await settleAsync();
        real.resolve({ status: 200, contentType: "text/event-stream" });
        await second;
        assert.equal(real.calls.length, 1, "清除强制位后回到真实注册位");
    });
});

describe("T-N3: Connection: close 条件化（spec §7）", () => {
    it("native 分支请求头不含 Connection: close——init 原样透传，XHR 零实例化", async () => {
        const instances = installXhr();
        LlmSseTransport.setShouldUseXhrOverrideForTests(true);
        const fake = createHangingTransport();
        LlmSseTransport.register(fake.transport);

        const promise = LlmSseTransport.post({ url: SSE_URL, init: { method: "POST", headers: { Authorization: "Bearer k" }, body: "{}" }, onChunk: () => {} });
        await settleAsync();
        fake.resolve({ status: 200, contentType: "text/event-stream" });
        await promise;

        // init 原样透传给 transport：公共层不注入 Connection: close（native 管子
        // 保留连接复用；挂死连接由用户手动终止）。
        assert.deepEqual(fake.calls[0]!.init.headers, {
            Authorization: "Bearer k",
        });
        assert.equal(
            instances.length,
            0,
            "close 头只存在于 XHR 分支的 setRequestHeader 路径",
        );
    });

    it("注销 native（模拟未注册/加载失败）回落 XHR 时 Connection: close 保留", async () => {
        mock.timers.enable();
        const instances = installXhr();
        LlmSseTransport.setShouldUseXhrOverrideForTests(true);
        const fake = createHangingTransport();
        // 先注册再注销：模拟「native 加载失败/运行中注销」的运行时回落路径。
        LlmSseTransport.register(fake.transport);
        LlmSseTransport.register(undefined);

        const promise = LlmSseTransport.post({ url: SSE_URL, init: { method: "POST", body: "{}", headers: { Authorization: "Bearer k", Connection: "keep-alive" } }, onChunk: () => {} });
        await settleAsync();

        assert.equal(fake.calls.length, 0, "注销后不再走 transport");
        const xhr = instances[0]!;
        const calls = xhr.setRequestHeader.mock.calls as Array<{
            arguments: [string, string];
        }>;
        const connCalls = calls.filter(
            (c) => c.arguments[0].toLowerCase() === "connection",
        );
        assert.equal(connCalls.length, 2, "用户头 + 传输层强制头各一次");
        assert.deepEqual(connCalls[0]!.arguments, ["Connection", "keep-alive"]);
        assert.deepEqual(
            connCalls[1]!.arguments,
            ["Connection", "close"],
            "回落 XHR 时保留 close（消灭可复用的死连接，spec §7）",
        );

        xhr.status = 200;
        xhr.onload?.();
        await promise;
    });
});

describe("T-N2: transport 超时错误映射 PROVIDER_STREAM_TIMEOUT 分级", () => {
    it("0 数据超时（name 形态）→ 'first-chunk'（可重试分级），文案只描述现象与来源", async () => {
        const fake = createHangingTransport();
        LlmSseTransport.register(fake.transport);

        const promise = LlmSseTransport.post({ url: SSE_URL, init: { method: "POST", body: "{}" }, onChunk: () => {} });
        await settleAsync();

        // native callTimeout 到点：无任何 onChunk 投递（首字黑洞形态；
        // 旧版安装包的 Kotlin 默认 600s 仍会走到这里）
        fake.reject(nameTimeoutError());

        await assert.rejects(
            promise,
            (err: unknown) => {
                assert.ok(
                    AppErrorOps.is(err, "PROVIDER_STREAM_TIMEOUT"),
                    `应映射为 PROVIDER_STREAM_TIMEOUT，实际：${String(err)}`,
                );
                assert.equal(err.name, "PROVIDER_STREAM_TIMEOUT");
                assert.equal(err.details?.phase, "first-chunk", "0 数据 → first-chunk 可重试");
                assert.equal(
                    err.details?.timeoutMs,
                    undefined,
                    "整调用预算已移除：错误不再携带 timeoutMs",
                );
                assert.match(
                    err.message,
                    /^LLM stream timed out waiting for the first chunk \(native timeout: /,
                    "文案只描述现象与来源（budget = detail 透传真实信息）",
                );
                assert.match(err.message, /native timeout:/, "detail 标记来源并透传真实信息");
                // 不冒充用户取消（isRequestAborted 三判据全不命中）
                assert.ok(!(err instanceof Error && err.name === "AbortError"));
                return true;
            },
        );
    });

    it("已投数据后超时（kind 字段形态）→ 'idle'（不自动重试分级）", async () => {
        const fake = createHangingTransport();
        LlmSseTransport.register(fake.transport);

        const chunks: string[] = [];
        const promise = LlmSseTransport.post({ url: SSE_URL, init: { method: "POST", body: "{}" }, onChunk: (chunk) => chunks.push(chunk) });
        await settleAsync();
        fake.emit('data: {"x":1}\n\n');
        fake.reject(kindTimeoutError());

        await assert.rejects(
            promise,
            (err: unknown) => {
                assert.ok(
                    AppErrorOps.is(err, "PROVIDER_STREAM_TIMEOUT") && err.details?.phase === "idle",
                );
                assert.equal(
                    err.details?.timeoutMs,
                    undefined,
                    "整调用预算已移除：错误不再携带 timeoutMs",
                );
                assert.match(
                    err.message,
                    /^LLM stream timed out after the last chunk \(native timeout: /,
                );
                return true;
            },
        );
        assert.equal(chunks.join(""), 'data: {"x":1}\n\n', "超时前数据已投递");
    });

    it("transport 普通错误原样上抛，不映射为超时", async () => {
        const fake = createHangingTransport();
        LlmSseTransport.register(fake.transport);

        const promise = LlmSseTransport.post({ url: SSE_URL, init: { method: "POST", body: "{}" }, onChunk: () => {} });
        await settleAsync();
        fake.reject(new Error("boom: network down"));

        await assert.rejects(promise, (err: unknown) => {
            assert.ok(!AppErrorOps.is(err, "PROVIDER_STREAM_TIMEOUT"));
            assert.ok(err instanceof Error);
            assert.equal((err as Error).message, "boom: network down");
            return true;
        });
    });
});

describe("native 分支时序（公共层上移后与 XHR/fetch 同一套语义）", () => {
    it("流中长静默不自动超时（空闲看门狗已退役）：promise 保持 pending，收尾正常", async () => {
        mock.timers.enable();
        const fake = createHangingTransport();
        LlmSseTransport.register(fake.transport);

        const promise = LlmSseTransport.post({ url: SSE_URL, init: { method: "POST", body: "{}" }, onChunk: () => {} });
        let settledFlag = false;
        promise.then(
            () => {
                settledFlag = true;
            },
            () => {
                settledFlag = true;
            },
        );
        await settleAsync();

        fake.emit('data: {"x":1}\n\n');
        // 推进远超原 idle 阈值的时长：不得产生任何自动超时/断流
        mock.timers.tick(STREAM_IDLE_TIMEOUT_MS * 20);
        await settleAsync();
        assert.equal(
            settledFlag,
            false,
            "流式不设固定空闲限制（产品拍板），长静默不得自动 settle",
        );

        // 公共层组合 signal 在静默期间保持未 abort（无自动断流）
        const opts = fake.calls[0]!.opts;
        assert.ok(opts?.signal != null, "port 收到组合 signal");
        assert.equal(opts.signal.aborted, false, "静默期间不主动断流");

        // transport 正常收尾：全链正常 settle
        fake.resolve({ status: 200, contentType: "text/event-stream" });
        await settleAsync();
        assert.equal(settledFlag, true, "transport 收尾后 promise 正常 settle");
    });

    it("首字黑洞由 transport callTimeout 承接：JS 侧不开 whole-call 定时器", async () => {
        mock.timers.enable();
        const fake = createHangingTransport();
        LlmSseTransport.register(fake.transport);

        const promise = LlmSseTransport.post({ url: SSE_URL, init: { method: "POST", body: "{}" }, onChunk: () => {} });
        let settledFlag = false;
        promise.then(
            () => {
                settledFlag = true;
            },
            () => {
                settledFlag = true;
            },
        );
        await settleAsync();

        // 推进超过原整调用预算（600s）：native 分支不 arm JS 定时器（XHR 不设
        // xhr.timeout、fetch 不开定时器、native 不下发预算——流式无任何自动
        // 超时），promise 必须仍 pending——首字黑洞的收敛来源是 transport 超时
        // 错误（如旧版安装包的 Kotlin 默认 600s），而非公共层 JS 兜底。
        mock.timers.tick(REMOVED_WHOLE_CALL_BUDGET_MS + 1_000);
        assert.equal(settledFlag, false, "JS 侧 whole-call 定时器不应存在");

        // transport callTimeout 错误到达 → 公共层映射分级收敛
        fake.reject(nameTimeoutError());
        await assert.rejects(
            promise,
            (err: unknown) =>
                AppErrorOps.is(err, "PROVIDER_STREAM_TIMEOUT") &&
                err.details?.phase === "first-chunk",
        );
    });

    it("用户取消：signal abort → transport AbortError 原样上抛，isRequestAborted 判据链路兼容", async () => {
        const userController = new AbortController();
        const fake: SseTransport = {
            post: (_url, _init, _onChunk, opts) =>
                new Promise((_resolve, reject) => {
                    opts?.signal?.addEventListener(
                        "abort",
                        () => {
                            // 模拟 wrapper：组合 signal abort → 原生断流 + AbortError 上抛
                            const err = new Error("Request aborted");
                            err.name = "AbortError";
                            reject(err);
                        },
                        { once: true },
                    );
                }),
        };
        LlmSseTransport.register(fake);

        const promise = LlmSseTransport.post({ url: SSE_URL, init: { method: "POST", body: "{}" }, onChunk: () => {}, providerId: "test-provider", signal: userController.signal });
        await settleAsync();
        userController.abort();

        await assert.rejects(promise, (err: unknown) => {
            assert.ok(err instanceof Error);
            assert.equal((err as Error).name, "AbortError");
            // 与 ⑤ 现有 isRequestAborted 三判据链路保持兼容（signal.aborted 命中）
            assert.equal(RequestAbort.isAborted(err, userController.signal), true);
            return true;
        });
    });
});
