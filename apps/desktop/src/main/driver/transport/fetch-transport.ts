/**
 * Desktop 的网络传输驱动实现（fetch 版，driver-system spec A.1/A.2/A.6）。
 *
 * 搬自 packages/core/src/internal/infra/llm-protocol/logic/llm-sse-transport.ts：
 * `postSse` 是该文件 `LlmSseTransport.post` 的 fetch 分支逐字搬（Desktop/CLI
 * 流式路径：assertOk 校验、空 body 防御、TextDecoder 解码、dispatchChunk 直投、
 * settle-once 守卫、用户 signal 转发组合 controller）；settle 三件
 * （resolveOnce / rejectOnce / noteActivity）与调试日志门 `logSse` 随分支同文件
 * 逐字搬。与旧实现只有两处端口适配：`post` 改名 `postSse` 且 resolve 不再携带
 * `{status, contentType}`（`HttpTransport.postSse` 返回 `Promise<void>`，消费侧
 * 不读返回值）；fetch 兜底由 `globalThis.fetch` 改为构造时注入的 `fetch` 成员——
 * 旧 `configureLlmFetch` 注入的 fetch 本就同时包住非流式与流式（旧 adapter 把
 * `fetchFn: this.fetchFn` 传进 post 的 fetch 分支），装配语义不变。
 *
 * @module driver/transport/fetch-transport
 */
import { AppError, HttpUtil, LogFactory, SseDispatch, type FetchFn } from "@novel-master/core/common";
import { type HttpTransport, type SsePostParams } from "@novel-master/core/driver/transport";

const log = LogFactory.create("llm.sse-transport");

const DEFAULT_LOG_TAG = "[novel-master/llm-sse]";

/** 调试日志门（搬自 llm-sse-transport 的 LlmSseTransport.logSse，判据逐字）。 */
function logSse(logTag: string, message: string, detail?: Record<string, unknown>): void {
    if (process.env.NM_DEBUG_LLM_FETCH !== "1") {
        const g = globalThis as { __NM_DEBUG_LLM_FETCH__?: boolean; __DEV__?: boolean };
        if (g.__NM_DEBUG_LLM_FETCH__ !== true && g.__DEV__ !== true) {
            return;
        }
    }
    log.debug(message, detail == null ? { logTag } : { logTag, ...detail });
}

/** 单次 postSse 的 per-request 编排槽（fetch 分支用到的字段照搬）。 */
type SsePostSettleCtx = {
    /** settle-once 终态守卫（catch 与迟到错误也直读）。 */
    settled: boolean;
    /** 已收响应数据累计字符数（原超时分级判据；fetch 分支只观测不判定）。 */
    processedLength: number;
    /** 最近一次响应数据到达时刻（诊断）。 */
    lastActivityAt: number;
    /** 原公共层骨架字段：fetch 分支无超时触发器、无消费者，逐字照搬保留。 */
    abortStream: (() => void) | undefined;
};

/** fetch 版网络传输驱动：fetch 成员由构造注入，postSse = 旧 fetch 分支。 */
export class FetchTransport implements HttpTransport {
    readonly name = "desktop-fetch";
    /** 非流式请求通道（装配注入：调试开关下是 logging fetch，否则全局 fetch）。 */
    readonly fetch: FetchFn;

    constructor(fetchFn: FetchFn) {
        this.fetch = fetchFn;
    }

    postSse(p: SsePostParams): Promise<void> {
        const { url, init, onChunk, providerId } = p;
        const logTag = p.logTag ?? DEFAULT_LOG_TAG;
        const signal = p.signal ?? init.signal ?? undefined;
        const fetchFn = p.fetchFn ?? this.fetch;

        return new Promise((resolve, reject) => {
            // per-request 编排槽：settle-once 守卫与观测计数（fetch 分支用到的字段照搬）。
            const ctx: SsePostSettleCtx = { settled: false, processedLength: 0, lastActivityAt: Date.now(), abortStream: undefined };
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

            // 组合自有 controller：用户 AbortSignal（停止生成）转发进来；公共层
            // 超时也经它主动断流。用户取消语义不变——signal abort →
            // controller.abort → fetch/reader 抛 AbortError → 上抛（与直接传
            // signal 等价）。
            const controller = new AbortController();
            if (signal != null) {
                if (signal.aborted) {
                    controller.abort();
                } else {
                    signal.addEventListener("abort", () => controller.abort(), { once: true });
                }
            }
            ctx.abortStream = controller.abort.bind(controller);

            const dispatchState = SseDispatch.createState();

            // 整调用预算已移除：fetch 分支不开任何超时定时器，挂死的连接由用户手动终止（signal → controller.abort）。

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
                        // settle 已被抢占（用户 abort 触发的 AbortError 迟到等）：
                        // 丢弃，不让它顶替既有终态。
                        return;
                    }
                    rejectOnce(error instanceof Error ? error : new Error(String(error)));
                }
            })();
        });
    }
}
