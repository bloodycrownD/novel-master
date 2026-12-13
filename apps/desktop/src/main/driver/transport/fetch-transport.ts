/**
 * Desktop 的网络传输驱动实现（fetch 版，driver-system spec A.1/A.2/A.6）。
 *
 * 搬自 packages/core/src/internal/infra/llm-protocol/logic/llm-sse-transport.ts：
 * `postSse` 是该文件 `LlmSseTransport.post` 的 fetch 分支逐字搬（Desktop/CLI
 * 流式路径：assertOk 校验、空 body 防御、TextDecoder 解码、dispatchChunk 直投、
 * settle-once 守卫、用户 signal 转发组合 controller）；settle 三件
 * （resolveOnce / rejectOnce / noteActivity）与调试日志门 `logSse` 随分支同文件
 * 逐字搬；fetch 分支只有一条成功收尾与一个观测打点更新点，settle 三件里的
 * resolveOnce / noteActivity 就地内联到各自唯一调用点（单引用不设壳），rejectOnce
 * 与 `logSse` 保留具名。与旧实现只有两处端口适配：`post` 改名 `postSse` 且 resolve 不再携带
 * `{status, contentType}`（`HttpTransport.postSse` 返回 `Promise<void>`，消费侧
 * 不读返回值）；fetch 兜底由 `globalThis.fetch` 改为构造时注入的 `fetch` 成员——
 * 旧 `configureLlmFetch` 注入的 fetch 本就同时包住非流式与流式（旧 adapter 把
 * `fetchFn: this.fetchFn` 传进 post 的 fetch 分支），装配语义不变。
 *
 * 超时外壳是旧 post 公共层的同一份壳，随传输实现走（拍板：每个传输自己把自己的
 * 超时映射成 PROVIDER_STREAM_TIMEOUT，不放回服务）：整调用预算已退役、流式无任何
 * 自动超时（fetch 分支不开定时器，见 postSse 内注释），但 fetch 层抛出的超时错误
 * （name "LlmSseTimeoutError" / kind "timeout" 判据，与旧 native 分支逐字一致）经
 * handleWholeCallTimeout 按「是否已收到响应数据」分级——0 字节 → first-chunk
 * （可重试）；有输出 → idle（不自动重试）——映射成 AppError("PROVIDER_STREAM_TIMEOUT",
 * { phase, detail }) 并打点；settle 竞态由 settled 守卫丢弃，超时 settle 后经
 * abortStream 收尾断流。与 apps/mobile 的 MobileTransport 壳逐字同一份。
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

/** 单次 postSse 的 per-request 编排槽（壳字段与 mobile-transport 同一份，fetch 分支共用）。 */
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
            // per-request 编排槽：settle-once 守卫、超时分级观测与收尾钩子进同一 ctx
            // （壳与 mobile-transport 同一份，fetch 分支用到的字段照搬）。
            const ctx: SsePostSettleCtx = { settled: false, processedLength: 0, lastActivityAt: Date.now(), abortStream: undefined, cleanupBranch: undefined, logTag };
            const rejectOnce = (error: Error): void => {
                if (ctx.settled) return;
                ctx.settled = true;
                reject(error);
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

            // 流式主体收进具名异步函数（iife 门禁不许内联定义即调用）：Promise 执行器是
            // 同步壳，声明提升、由末尾 void 触发；闭包捕获（fetchFn/ctx/rejectOnce/
            // handleWholeCallTimeout）不变，语义与原 IIFE 逐字一致。
            async function runFetchStream(): Promise<void> {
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
                        // 分发语义。观测打点只更新 lastActivityAt / processedLength
                        // （唯一更新点），不参与任何超时判定。
                        const chunk = decoder.decode(value, { stream: true });
                        ctx.lastActivityAt = Date.now();
                        ctx.processedLength += chunk.length;
                        SseDispatch.dispatchChunk(chunk, dispatchState, onChunk, (bytes) => logSse(logTag, "fetch first chunk", { bytes }));
                    }

                    if (!ctx.settled) {
                        ctx.settled = true;
                        resolve();
                    }
                } catch (error) {
                    if (ctx.settled) {
                        // settle 已被抢占（用户 abort 触发的 AbortError 迟到等）：
                        // 丢弃，不让它顶替既有终态。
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
            }
            void runFetchStream();
        });
    }
}
