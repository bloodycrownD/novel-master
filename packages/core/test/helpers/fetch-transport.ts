/**
 * 测试夹具：Node 全局 fetch 实现的网络传输驱动（driver-system spec A.1/A.6）。
 *
 * `postSse` 逐字照搬 `internal/infra/llm-protocol/logic/llm-sse-transport.ts`
 * 的 fetch 分支（Desktop/CLI 同款行为：assertOk 校验、空 body 防御、TextDecoder
 * 解码、dispatchChunk 直投、settle-once 守卫、用户 signal 转发组合 controller）；
 * `registerFetchTransportForTests()` 调用一次即登记进 `TransportRegistry`，
 * 需要在「已登记传输」状态下跑的核心路径用它（未登记时流式请求断言报错
 * 「网络传输驱动没有登记」）。仅供测试使用；测试收尾用 `TransportRegistry.clear()`。
 *
 * 超时外壳与两端传输实现同一份（拍板：映射跟传输实现走）：fetch 层抛出的超时
 * 错误（name "LlmSseTimeoutError" / kind "timeout" 判据，与旧 native 分支逐字一致）
 * 经 handleWholeCallTimeout 按「是否已收到响应数据」分级——0 字节 → first-chunk
 * （可重试）；有输出 → idle（不自动重试）——映射成 AppError("PROVIDER_STREAM_TIMEOUT",
 * { phase, detail }) 并打点，settle 竞态由 settled 守卫丢弃，超时 settle 后经
 * abortStream 收尾断流。没有这份映射，服务层「不吞超时」的行为测不出来。
 *
 * @module test/helpers/fetch-transport
 */

import { AppError } from "@/api/common/index.js";
import { LogFactory } from "@/api/common/index.js";
import { SseDispatch } from "@/api/common/index.js";
import { HttpUtil } from "@/api/common/index.js";
import { TransportRegistry, type HttpTransport, type SsePostParams } from "@/api/driver/transport.js";

const log = LogFactory.create("test.fetch-transport");

const DEFAULT_LOG_TAG = "[novel-master/llm-sse]";

/** 调试日志门（与 llm-sse-transport 的 logSse 同款判据，逐字照搬）。 */
function logSse(logTag: string, message: string, detail?: Record<string, unknown>): void {
    if (process.env.NM_DEBUG_LLM_FETCH !== "1") {
        const g = globalThis as { __NM_DEBUG_LLM_FETCH__?: boolean; __DEV__?: boolean };
        if (g.__NM_DEBUG_LLM_FETCH__ !== true && g.__DEV__ !== true) {
            return;
        }
    }
    log.debug(message, detail == null ? { logTag } : { logTag, ...detail });
}

/** 单次 postSse 的 per-request 编排槽（壳字段与两端传输实现同一份）。 */
type SsePostSettleCtx = {
    /** settle-once 终态守卫（catch 与迟到错误也直读）。 */
    settled: boolean;
    /** 已收响应数据累计字符数（超时分级判据）。 */
    processedLength: number;
    /** 最近一次响应数据到达时刻（诊断）。 */
    lastActivityAt: number;
    /** 分支注册的断流钩子（超时 settle 后主动断流）：fetch 为 controller.abort。 */
    abortStream: (() => void) | undefined;
    /** 分支注册的终态清理钩子（幂等；fetch 分支无注册项，超时收尾照搬公共层空钩子）。 */
    cleanupBranch: (() => void) | undefined;
    /** 日志标签（超时日志用）。 */
    logTag: string;
};

/** Node 全局 fetch 版传输（fetch 方法即全局 fetch；postSse = fetch 分支逐字）。 */
export const FetchTransportForTests: HttpTransport = {
    name: "node-fetch",
    fetch: (...args) => globalThis.fetch(...args),

    postSse(p: SsePostParams): Promise<void> {
        const { url, init, onChunk, providerId } = p;
        const logTag = p.logTag ?? DEFAULT_LOG_TAG;
        const signal = p.signal ?? init.signal ?? undefined;

        return new Promise((resolve, reject) => {
            // per-request 编排槽：settle-once 守卫、超时分级观测与收尾钩子进同一 ctx
            // （壳与两端传输实现同一份，fetch 分支用到的字段照搬）。
            const ctx: SsePostSettleCtx = { settled: false, processedLength: 0, lastActivityAt: Date.now(), abortStream: undefined, cleanupBranch: undefined, logTag };
            const resolveOnce = (): void => {
                if (ctx.settled) return;
                ctx.settled = true;
                resolve();
            };
            const rejectOnce = (error: Error): void => {
                if (ctx.settled) return;
                ctx.settled = true;
                reject(error);
            };
            const noteActivity = (bytes: number): void => {
                ctx.lastActivityAt = Date.now();
                ctx.processedLength += bytes;
            };
            // nm-style: keep-local — 传输超时外壳的分级映射与打点（与 mobile-transport 的
            // SsePostSettle.handleWholeCallTimeout 同一份，函数体逐字；拍板：映射跟传输实现走）。
            // 进入这里的只有 fetch 层抛出的超时错误（如旧版安装包的 Kotlin 默认 600s callTimeout
            // 等包装 fetch 的超时预算），见下方 catch 的形态识别。
            const handleWholeCallTimeout = (bufferedBytes: () => number, detail?: string): void => {
                if (ctx.settled) {
                    // 迟到的触发与其它 settle 来源竞态：丢弃。
                    return;
                }
                const phase = ctx.processedLength > 0 ? "idle" : "first-chunk";
                logSse(ctx.logTag, "stream timeout", {
                    phase,
                    source: detail ?? "transport",
                    lastActivityAt: ctx.lastActivityAt,
                    processedLength: ctx.processedLength,
                    bufferedBytes: bufferedBytes(),
                });
                // 错误形态为 AppError("PROVIDER_STREAM_TIMEOUT")：phase 进 params
                // （重试分级经 details.phase 判），detail 承载动态 message 文案（失败链占位文案依赖它）。
                // 这里没有预算数值可报：文案只描述现象与来源（budget）。
                const budget = detail ?? "transport timeout";
                const timeoutDetail = phase === "first-chunk" ? `LLM stream timed out waiting for the first chunk (${budget})` : `LLM stream timed out after the last chunk (${budget})`;
                rejectOnce(new AppError("PROVIDER_STREAM_TIMEOUT", { phase, detail: timeoutDetail }));
                ctx.abortStream?.();
                ctx.cleanupBranch?.();
            };

            // 组合自有 controller：用户 AbortSignal（停止生成）转发进来（fetch 分支逐字）。
            const controller = new AbortController();
            if (signal != null) {
                if (signal.aborted) {
                    controller.abort();
                } else {
                    signal.addEventListener("abort", () => controller.abort(), { once: true });
                }
            }
            ctx.abortStream = controller.abort.bind(controller);

            const fetchFn = p.fetchFn ?? globalThis.fetch;
            const dispatchState = SseDispatch.createState();

            void (async () => {
                try {
                    const response = await fetchFn(url, { ...init, signal: controller.signal });
                    const checked = await HttpUtil.assertOk(response, providerId);
                    if (!checked.ok) {
                        rejectOnce(checked.error);
                        return;
                    }

                    if (response.body == null) {
                        const contentType = response.headers.get("content-type") ?? "none";
                        // SSE transport 的失败通道是 Promise reject（与文件内其余错误路径同款）：
                        // transport 边界不返 Result，AppError 经 rejectOnce 上行，由 adapter 收口。
                        const detail = `Empty streaming response body (HTTP ${response.status}, content-type: ${contentType}). This environment does not support fetch stream bodies.`;
                        rejectOnce(new AppError("PROVIDER_HTTP_ERROR", { detail, providerId }));
                        return;
                    }

                    logSse(logTag, "fetch stream start", {
                        status: response.status,
                        contentType: response.headers.get("content-type"),
                    });

                    const reader = response.body.getReader();
                    const decoder = new TextDecoder();

                    while (true) {
                        const { done, value } = await reader.read();
                        if (done) {
                            break;
                        }
                        // fetch 在此完成 UTF-8 解码，再经公共 dispatchChunk 直投
                        // onChunk（即时转发，无节流）；首包日志与 XHR 路径共用同一套
                        // 分发语义。noteActivity 只更新观测打点（lastActivityAt /
                        // processedLength），不参与任何超时判定。
                        const chunk = decoder.decode(value, { stream: true });
                        noteActivity(chunk.length);
                        SseDispatch.dispatchChunk(chunk, dispatchState, onChunk, (bytes) => logSse(logTag, "fetch first chunk", { bytes }));
                    }

                    resolveOnce();
                } catch (error) {
                    if (ctx.settled) {
                        // 已 settle（用户 abort 触发的 AbortError 迟到等）：丢弃，不顶替既有终态。
                        return;
                    }
                    const transportError = typeof error === "object" && error !== null ? (error as { name?: unknown; kind?: unknown }) : undefined;
                    if (transportError != null && (transportError.name === "LlmSseTimeoutError" || transportError.kind === "timeout")) {
                        // fetch 层抛出的超时错误（判据与旧 native 分支逐字一致）：映射同一分级语义。
                        // detail 透传 fetch 层错误的真实信息。
                        handleWholeCallTimeout(() => 0, `fetch timeout: ${error instanceof Error ? error.message : String(error)}`);
                        return;
                    }
                    rejectOnce(error instanceof Error ? error : new Error(String(error)));
                }
            })();
        });
    },
} as const;

/** 把 fetch 版传输登记进 TransportRegistry（一次调用即登记）。 */
export function registerFetchTransportForTests(): void {
    TransportRegistry.register(FetchTransportForTests);
}
