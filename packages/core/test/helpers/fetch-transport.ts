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

/** Node 全局 fetch 版传输（fetch 方法即全局 fetch；postSse = fetch 分支逐字）。 */
export const FetchTransportForTests: HttpTransport = {
    name: "node-fetch",
    fetch: (...args) => globalThis.fetch(...args),

    postSse(p: SsePostParams): Promise<void> {
        const { url, init, onChunk, providerId } = p;
        const logTag = p.logTag ?? DEFAULT_LOG_TAG;
        const signal = p.signal ?? init.signal ?? undefined;

        return new Promise((resolve, reject) => {
            // per-request 编排槽：settle-once 守卫与观测计数（fetch 分支用到的字段照搬）。
            const ctx = { settled: false, processedLength: 0, lastActivityAt: Date.now() };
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

            // 组合自有 controller：用户 AbortSignal（停止生成）转发进来（fetch 分支逐字）。
            const controller = new AbortController();
            if (signal != null) {
                if (signal.aborted) {
                    controller.abort();
                } else {
                    signal.addEventListener("abort", () => controller.abort(), { once: true });
                }
            }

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
