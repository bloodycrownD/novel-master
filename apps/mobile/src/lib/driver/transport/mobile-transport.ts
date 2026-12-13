/**
 * 手机端的网络传输驱动（HttpTransport 实现，driver-system spec A.1/A.3）。
 *
 * 来源：逐字搬自 core 的
 * `packages/core/src/internal/infra/llm-protocol/logic/llm-sse-transport.ts`
 * （该文件标「待搬」，两端搬完后删除）——post 整个函数体落进
 * {@link MobileTransport.postSse}，原生优先 → XHR → fetch 三条分支、
 * `Connection: close` 只在回落 XHR 分支设置、XHR 分支的 32 毫秒整流、
 * 每次调用重新检查原生登记位，全部保留。与原文件的差异只有两处形状：
 * post 更名 postSse、返回类型按 HttpTransport 端口收成 `Promise<void>`
 * （内部 Promise 仍以 `{status, contentType}` 兑现，尾部弃值）。
 *
 * 原生那一格的登记接口保留为 static（{@link MobileTransport.register}，槽位
 * 仍是模块级 holder）：给 `NativeSse.registerWith` 用（native 可用时登记原生
 * 管子，逐请求择优走 native；缺位自动回落 XHR）。fetch 成员由构造时给——本类
 * 住应用端，不受核心包「构造函数不收参数」的约束；装配层把 native shim（开发
 * 环境再包 DebugFetch）传进来。
 *
 * @module lib/driver/transport/mobile-transport
 */

import {AppError, HttpUtil, LogFactory, SseChunkEmitter, SseDispatch, Text, type FetchFn} from '@novel-master/core/common';
import type {HttpTransport, SseByteHandler, SsePostParams} from '@novel-master/core/driver/transport';

const log = LogFactory.create('llm.sse-transport');

/** 原生注册槽收的传输形状（原 core `SseTransport` 逐字；与 llm-sse-native 的同名接口结构兼容）。 */
export interface SseTransport {
    post(
        url: string,
        init: RequestInit,
        onChunk: SseByteHandler,
        opts?: {
            providerId?: string;
            signal?: AbortSignal;
            logTag?: string;
            /** 可选的整调用预算（毫秒）。core 不下发；只有显式传入正值时实现才设 callTimeout。 */
            wholeCallTimeoutMs?: number;
        }
    ): Promise<{ status: number; contentType: string | null }>;
}

/** 传输注册槽（模块内 holder，对象管理）：真实注册位与测试强制位，逐请求判定用。 */
const transportSlots = {
    registered: undefined as SseTransport | undefined,
    overrideForTests: undefined as SseTransport | undefined,
};

const DEFAULT_LOG_TAG = '[novel-master/llm-sse]';

/** Minimal XHR surface used by SSE transport (Node types omit DOM lib). */
type SseXmlHttpRequest = {
    open(method: string, url: string): void;
    setRequestHeader(name: string, value: string): void;
    send(body: unknown): void;
    abort(): void;
    responseText: string;
    status: number;
    onprogress: (() => void) | null;
    onload: (() => void) | null;
    onerror: (() => void) | null;
    onabort: (() => void) | null;
    ontimeout: (() => void) | null;
    getResponseHeader(name: string): string | null;
};

type SseXmlHttpRequestConstructor = new () => SseXmlHttpRequest;

function getXmlHttpRequestCtor(): SseXmlHttpRequestConstructor | undefined {
    return (globalThis as { XMLHttpRequest?: SseXmlHttpRequestConstructor }).XMLHttpRequest;
}

/** RN 判定缓存与测试强制位（模块内 holder，对象管理）。 */
const xhrSelection = {
    /** 进程寿命内缓存的 RN 判定结果。 */
    cached: undefined as boolean | undefined,
    /** @internal Test hook to force or clear transport selection. */
    overrideForTests: undefined as boolean | undefined,
};

/** post 成功终态载荷（resolveOnce 与 SseTransport.post 共用形状）。 */
type SsePostResult = { status: number; contentType: string | null };

/** 分发台账形状（dispatch-sse-chunk 内部类型，推导引用）。 */
type SseDispatchState = ReturnType<typeof SseDispatch.createState>;

/** XHR 分支整流 emitter 的 handle 形状（sse-chunk-emitter 内部类型，推导引用）。 */
type SseEmitterHandle = ReturnType<typeof SseChunkEmitter.create>;

/**
 * 单次 post 的 per-request 编排槽：settle-once 守卫、whole-call 定时器、观测
 * 计数与 XHR 游标进同一 ctx，模块函数族共享——变异共享由槽承载而不是复制值。
 */
type SsePostSettleCtx = {
    /** settle-once 终态守卫（onprogress/onload 与迟到错误回调也直读）。 */
    settled: boolean;
    /** 已收响应数据累计字符数（超时分级判据）。 */
    processedLength: number;
    /** 最近一次响应数据到达时刻（诊断）。 */
    lastActivityAt: number;
    /** 分支注册的断流钩子（超时 settle 后主动断流）：XHR 为 xhr.abort；fetch 与 native 为 controller.abort（native 经 opts.signal 由 wrapper 转发到原生 sseAbort）。 */
    abortStream: (() => void) | undefined;
    /** 分支注册的终态清理钩子（XHR 的 emitter.dispose 等，幂等）。 */
    cleanupBranch: (() => void) | undefined;
    /** XHR responseText 消费游标（deliverNewText 的 slice 起点，跨回调推进）。 */
    xhrCursor: number;
    /** 日志标签（超时日志用）。 */
    logTag: string;
};

/** native 分支单次 chunk 投递参数（>4 参收口，{@link SsePostSettle.deliverNativeChunk}）。 */
type SseNativeChunkParams = { readonly ctx: SsePostSettleCtx; readonly state: SseDispatchState; readonly onChunk: SseByteHandler; readonly logTag: string; readonly chunk: string };

/** XHR 分支新文本投递参数（>4 参收口，{@link SsePostSettle.deliverNewText}）。 */
type SseNewTextParams = { readonly ctx: SsePostSettleCtx; readonly xhr: SseXmlHttpRequest; readonly state: SseDispatchState; readonly emitter: SseEmitterHandle; readonly logTag: string };

// nm-style: keep-public — 调试日志门（NM_DEBUG_LLM_FETCH / __DEV__ 判据）独立承载，
// 三条分支与超时分级共用；内联会在每个调用点复制同一开关判断。
/** SSE 传输的调试日志门（与原文件逐字）。 */
function logSse(logTag: string, message: string, detail?: Record<string, unknown>): void {
    if (process.env.NM_DEBUG_LLM_FETCH !== '1') {
        const g = globalThis as { __NM_DEBUG_LLM_FETCH__?: boolean; __DEV__?: boolean };
        if (g.__NM_DEBUG_LLM_FETCH__ !== true && g.__DEV__ !== true) {
            return;
        }
    }
    log.debug(message, detail == null ? { logTag } : { logTag, ...detail });
}

// nm-style: keep-public — 独立承载 xhrSelection 共享状态（进程寿命 RN 判定缓存 + 测试强制位）的读写门面；内联进 post 的分支条件会把「override → 缓存命中 → 计算并写缓存」的状态机拆进 Promise 构造器。
/**
 * True on React Native where fetch streaming bodies are unavailable.
 * Result is cached for the process lifetime.
 */
function shouldUseXhr(): boolean {
    if (xhrSelection.overrideForTests !== undefined) {
        return xhrSelection.overrideForTests;
    }
    if (xhrSelection.cached !== undefined) {
        return xhrSelection.cached;
    }
    // RN exposes XMLHttpRequest and sets navigator.product; Node/CLI do not.
    xhrSelection.cached = getXmlHttpRequestCtor() != null && (globalThis as { navigator?: { product?: string } }).navigator?.product === 'ReactNative';
    return xhrSelection.cached;
}

/**
 * settle / 投递族（同主体：SsePostSettleCtx 生命周期）——收同一 namespace，
 * ctx 显式传参形态不变（纯机械重组，体与顺序逐字保持）。
 */
const SsePostSettle = {
    /** settle-once resolve：先抢占 settled 守卫，再兑现。 */
    resolveOnce(ctx: SsePostSettleCtx, resolve: (value: SsePostResult) => void, value: SsePostResult): void {
        if (ctx.settled) return;
        ctx.settled = true;
        resolve(value);
    },

    /** settle-once reject（transport 边界的 Promise reject 通道，throw 语义不变）。 */
    rejectOnce(ctx: SsePostSettleCtx, reject: (error: Error) => void, error: Error): void {
        if (ctx.settled) return;
        ctx.settled = true;
        reject(error);
    },

    /** 响应数据到达（含空增量/解码滞后的增量）：`bytes` 为本次解码后新增字符数。 */
    noteActivity(ctx: SsePostSettleCtx, bytes: number): void {
        ctx.lastActivityAt = Date.now();
        ctx.processedLength += bytes;
    },

    /**
     * transport 超时的公共映射：按「是否已收到响应数据」分级——0 字节 → first-chunk
     * （可重试，Connection: close 保证重试走新连接）；有输出 → idle（不自动重试，走失败链）。
     * 整调用预算已移除，公共层自己不再触发超时；进入这里的只有 native transport 抛出的
     * 超时错误（旧版安装包的 Kotlin 默认 600s）与 XHR 的 ontimeout 回调（未设超时，留作防御）。
     * `detail` 区分来源；`bufferedBytes` 由调用方绑定（读值时刻=超时触发时刻）。
     */
    handleWholeCallTimeout(ctx: SsePostSettleCtx, reject: (error: Error) => void, bufferedBytes: () => number, detail?: string): void {
        if (ctx.settled) {
            // 迟到的触发与其它 settle 来源竞态：丢弃。
            return;
        }
        const phase = ctx.processedLength > 0 ? 'idle' : 'first-chunk';
        logSse(ctx.logTag, 'stream timeout', {
            phase,
            source: detail ?? 'transport',
            lastActivityAt: ctx.lastActivityAt,
            processedLength: ctx.processedLength,
            bufferedBytes: bufferedBytes(),
        });
        // 错误形态为 AppError("PROVIDER_STREAM_TIMEOUT")：phase 进 params
        // （重试分级经 details.phase 判），detail 承载动态 message 文案（失败链占位文案依赖它）。
        // 这里没有预算数值可报：文案只描述现象与来源（budget）。
        const budget = detail ?? 'transport timeout';
        const timeoutDetail = phase === 'first-chunk' ? `LLM stream timed out waiting for the first chunk (${budget})` : `LLM stream timed out after the last chunk (${budget})`;
        SsePostSettle.rejectOnce(ctx, reject, new AppError('PROVIDER_STREAM_TIMEOUT', { phase, detail: timeoutDetail }));
        ctx.abortStream?.();
        ctx.cleanupBranch?.();
    },

    // nm-style: keep-public — native 分支专用投递接缝：成员形态让 transport.post 的四个普通实参
    // 保持同行（一行转调，signatures ARGS 判定只看普通实参是否拆行）；内联即回到分支内多语句
    // 回调、实参拆行。与 XHR 分支 deliverNewText 同族对称，单调用点是形态结果而非内联候选。
    /** native 分支 chunk 投递（wrapper 多次异步调用）：观测计数与首包台账经 ctx/state 共享，裸参数化会拆散台账。 */
    deliverNativeChunk(p: SseNativeChunkParams): void {
        SsePostSettle.noteActivity(p.ctx, p.chunk.length);
        SseDispatch.dispatchChunk(p.chunk, p.state, p.onChunk, (bytes) => logSse(p.logTag, 'native first chunk', { bytes }));
    },

    /** XHR 分支新文本投递：按 ctx.xhrCursor 切增量，游标与观测计数经 ctx 原子推进（settled 守卫由调用侧直读）。 */
    deliverNewText(p: SseNewTextParams): void {
        const text = p.xhr.responseText;
        if (text.length <= p.ctx.xhrCursor) {
            return;
        }
        const chunk = text.slice(p.ctx.xhrCursor);
        p.ctx.xhrCursor = text.length;
        SsePostSettle.noteActivity(p.ctx, chunk.length);
        // 经公共 dispatchChunk 转发到 emitter（节流由 emitter 负责），首包日志统一在此。
        SseDispatch.dispatchChunk(chunk, p.state, p.emitter.append, (bytes) => logSse(p.logTag, 'xhr first chunk', { bytes }));
    },
} as const;

/**
 * 手机端网络传输驱动：原生优先、回落 XHR、再回落 fetch 的 HttpTransport 实现。
 */
export class MobileTransport implements HttpTransport {
    /** 驱动名（HttpTransport.name；TransportRegistry 是单槽登记，名字仅描述用）。 */
    readonly name = 'mobile';

    /** 非流式请求的 fetch（构造时给：native shim，开发环境由装配层包 DebugFetch）。 */
    readonly fetch: FetchFn;

    constructor(fetch: FetchFn) {
        this.fetch = fetch;
    }

    /**
   * 注册/注销 SSE 传输实现（app 装配层调用；mobile 注册 native 管子）。
   * 传 `undefined` 注销——逐请求运行时判定，注销后同进程内自动回落 XHR/fetch
   * （`Connection: close` 条件化的前提，spec llm-stream-native §7）。
   */
    static register(transport: SseTransport | undefined): void {
        transportSlots.registered = transport;
    }

    /** @internal Test hook: force a fake transport; `undefined` restores. */
    // nm-style: keep-public — 测试注入点：transportSlots.overrideForTests 是传输择优的共享强制位，mobile 用例借它注入 fake transport 才能在无原生管子的测试环境覆盖 native 分支（priority 高于真实注册位，删除即无法隔离择优逻辑）。
    static setOverrideForTests(transport: SseTransport | undefined): void {
        transportSlots.overrideForTests = transport;
    }

    /** @internal Reset cached RN detection and transport test overrides. */
    // nm-style: keep-public — 测试隔离点：xhrSelection.cached 是进程寿命共享缓存、两个强制位是跨用例共享状态，用例间不重置会把上一例的 RN 判定/分支强制泄漏进下一例（缓存为特性、生产永不重置，故只有测试需要此入口）。
    static resetShouldUseXhrCacheForTests(): void {
        xhrSelection.cached = undefined;
        xhrSelection.overrideForTests = undefined;
        transportSlots.overrideForTests = undefined;
    }

    /** @internal Force XHR/fetch branch in tests. */
    // nm-style: keep-public — 测试注入点：xhrSelection.overrideForTests 是 XHR/fetch 择优的共享强制位，桌面/CLI 测试环境没有 XMLHttpRequest、不强制永远进不了 XHR 分支（RN 主力路径由它才可测）。
    static setShouldUseXhrOverrideForTests(value: boolean | undefined): void {
        xhrSelection.overrideForTests = value;
        xhrSelection.cached = undefined;
    }

    /**
   * POST and deliver SSE text chunks incrementally (UTF-8 decoded strings).
   * HTTP 4xx/5xx reject `PROVIDER_HTTP_ERROR` AppError。
   *
   * 传输三分支逐请求择优（registered native → XHR → fetch）；whole-call
   * 语义与 settle 守卫在公共层装配。函数体自 core llm-sse-transport.ts 的
   * post 逐字搬入（见模块头），仅 post→postSse 更名、返回值弃为 void。
   */
    postSse(p: SsePostParams): Promise<void> {
        const { url, init, onChunk, providerId } = p;
        const logTag = p.logTag ?? DEFAULT_LOG_TAG;
        const signal = p.signal ?? init.signal ?? undefined;
        const method = init.method ?? 'POST';

        // 三分支逐请求运行时判定（spec §3）：registered native → XHR → fetch。
        // 测试强制位优先于真实注册位；native 未注册时同进程自动回落 XHR。
        const transport = transportSlots.overrideForTests ?? transportSlots.registered;
        const usedRegisteredTransport = transport != null;
        let kind: 'native' | 'xhr' | 'fetch';
        if (usedRegisteredTransport) {
            kind = 'native';
        } else if (shouldUseXhr()) {
            kind = 'xhr';
        } else {
            kind = 'fetch';
        }

        logSse(logTag, '→', { method, url, transport: kind });

        return new Promise<SsePostResult>((resolve, reject) => {
            // ===== 公共层（whole-call / settle 守卫上移，三分支共用）=====
            // per-request 编排槽：settle-once 守卫、whole-call 定时器、观测计数与
            // XHR 游标进同一 ctx（模块函数族共享；settle-once 顺序逐字保持——先
            // 抢占 settled，再清定时器/断流清理，防 isRequestAborted 吞成 partial）。
            const ctx: SsePostSettleCtx = {
                settled: false,
                processedLength: 0,
                lastActivityAt: Date.now(),
                abortStream: undefined,
                cleanupBranch: undefined,
                xhrCursor: 0,
                logTag,
            };

            // 流空闲看门狗已移除——流式的合法停顿（思考、工具调用非流段服务端憋生成、
            // 排队）与死流无法区分，固定阈值必然误杀（GLM tool_stream 默认 false）。
            // 整调用预算（callTimeout / xhr.timeout / whole-call 定时器）也已移除：
            // 流式没有任何自动超时，挂死的连接由用户手动终止。settle 守卫时序
            // （先抢占 settle、再断流清理，防 isRequestAborted 吞成 partial）仍由下方分支沿用。

            // ===== 分支执行（分支内只保留传输专属清理）=====

            if (transport != null) {
                /**
         * native 分支：registered transport 承载传输（合批后的 chunk 事件由
         * wrapper 转成 onChunk 调用）。whole-call 语义在公共层：
         * 整调用预算已移除：不下发预算、JS 侧也不开定时器；transport 自身抛出的超时错误（如旧版安装包的 Kotlin 默认 600s）仍按下方的形态识别映射。
         *
         * abort 语义走 opts.signal（与 fetch 分支同构）：用户 signal（停止
         * 生成）与公共层超时断流共用一个组合 controller，wrapper 侧监听并
         * 转发到原生 sseAbort。用户取消抛 AbortError 形态原样上抛，
         * isRequestAborted 判据链路保持兼容。
         */
                const controller = new AbortController();
                if (signal != null) {
                    if (signal.aborted) {
                        controller.abort();
                    } else {
                        signal.addEventListener('abort', () => controller.abort(), { once: true });
                    }
                }
                ctx.abortStream = controller.abort.bind(controller);

                const dispatchState = SseDispatch.createState();
                const postOptions = { providerId, signal: controller.signal, logTag };

                // native 侧已合批（~10 事件/s），JS 侧直投（与 fetch 同款即时转发）；
                // 观测计数与首包台账经 ctx/state 共享。
                void transport.post(url, init, (chunk) => SsePostSettle.deliverNativeChunk({ ctx, state: dispatchState, onChunk, logTag, chunk }), postOptions).then(
                    (result) => {
                        SsePostSettle.resolveOnce(ctx, resolve, result);
                    },
                    (error: unknown) => {
                        if (ctx.settled) {
                            // 公共层已以超时错误 settle：断流导致的迟到错误在此丢弃，
                            // 不让它顶替/竞态超时错误。
                            return;
                        }
                        const transportError = typeof error === 'object' && error !== null ? (error as { name?: unknown; kind?: unknown }) : undefined;
                        if (transportError != null && (transportError.name === 'LlmSseTimeoutError' || transportError.kind === 'timeout')) {
                            // native transport 抛出超时错误（只剩旧版安装包的 Kotlin 默认 600s）：映射同一分级语义（spec §3）。
                            // detail 透传 wrapper 错误的真实信息。
                            SsePostSettle.handleWholeCallTimeout(ctx, reject, () => 0, `native timeout: ${error instanceof Error ? error.message : String(error)}`);
                            return;
                        }
                        SsePostSettle.rejectOnce(ctx, reject, error instanceof Error ? error : new Error(String(error)));
                    }
                );
            } else if (kind === 'xhr') {
                /** XHR 分支：RN 上 fetch 无流式 body 时的主力路径（无 native 注册时）。 */
                const XhrCtor = getXmlHttpRequestCtor();
                if (XhrCtor == null) {
                    SsePostSettle.rejectOnce(ctx, reject, new AppError('PROVIDER_HTTP_ERROR', { detail: 'XMLHttpRequest is not available in this environment', providerId }));
                    return;
                }

                const xhr = new XhrCtor();
                const dispatchState = SseDispatch.createState();
                const emitter = SseChunkEmitter.create(onChunk);

                ctx.abortStream = xhr.abort?.bind(xhr);
                ctx.cleanupBranch = emitter.dispose.bind(emitter);

                xhr.open(init.method ?? 'POST', url);
                // 整调用预算已移除：不设 xhr.timeout（0 = 不超时），挂死的连接由用户手动终止（signal → xhr.abort）。

                if (signal != null) {
                    if (signal.aborted) {
                        emitter.dispose();
                        SsePostSettle.rejectOnce(ctx, reject, new AppError('PROVIDER_HTTP_ERROR', { detail: 'Request aborted', providerId }));
                        return;
                    }
                    signal.addEventListener('abort', () => xhr.abort(), { once: true });
                }

                xhr.onprogress = () => {
                    // settle 即终态：超时/中止抢占 settle 后，RN 可能仍补发迟到进度
                    // 回调（run 上与 ontimeout 竞态），此时不得再投递任何数据。
                    if (ctx.settled) return;
                    // 任何响应数据到达（含 UTF-8 解码滞后的空增量）：更新观测打点
                    //（lastActivityAt / processedLength），不参与任何超时判定。
                    SsePostSettle.noteActivity(ctx, 0);
                    SsePostSettle.deliverNewText({ ctx, xhr, state: dispatchState, emitter, logTag });
                };

                // 未设 xhr.timeout，RN 不会派发 'timeout'；留作防御——真到了也走公共层的超时分级。
                // rejectOnce 抢占 settle 后，RN 后续补发的 load/error/abort 回调被 settled 守卫丢弃。
                xhr.ontimeout = () => {
                    SsePostSettle.handleWholeCallTimeout(ctx, reject, () => emitter.bufferedLength());
                };

                xhr.onload = () => {
                    // settle 即终态：超时/中止 settle 后迟到的完成回调不得补投 tail、
                    // 也不得用 resolve/reject 顶替既有终态。
                    if (ctx.settled) return;
                    SsePostSettle.deliverNewText({ ctx, xhr, state: dispatchState, emitter, logTag });
                    // Synchronous flush on complete: no async drain chain; guarantees tail delivery.
                    const tail = emitter.flush();
                    if (tail.length > 0) {
                        onChunk(tail);
                    }

                    const status = xhr.status;
                    const contentType = xhr.getResponseHeader('Content-Type');
                    logSse(logTag, 'xhr complete', { status, contentType });

                    if (status < 200 || status >= 300) {
                        const body = xhr.responseText;
                        const snippet = Text.truncate(body, 500);
                        SsePostSettle.rejectOnce(ctx, reject, new AppError('PROVIDER_HTTP_ERROR', { detail: `HTTP ${status}: ${snippet}`, providerId }));
                        return;
                    }

                    SsePostSettle.resolveOnce(ctx, resolve, { status, contentType });
                };

                xhr.onerror = () => {
                    emitter.dispose();
                    SsePostSettle.rejectOnce(ctx, reject, new AppError('PROVIDER_HTTP_ERROR', { detail: 'XHR network error', providerId }));
                };

                xhr.onabort = () => {
                    emitter.dispose();
                    SsePostSettle.rejectOnce(ctx, reject, new AppError('PROVIDER_HTTP_ERROR', { detail: 'Request aborted', providerId }));
                };

                const headers = init.headers;
                if (headers != null) {
                    if (headers instanceof Headers) {
                        headers.forEach((value, key) => {
                            xhr.setRequestHeader(key, value);
                        });
                    } else if (Array.isArray(headers)) {
                        for (const [key, value] of headers) {
                            xhr.setRequestHeader(key, value);
                        }
                    } else {
                        for (const [key, value] of Object.entries(headers)) {
                            xhr.setRequestHeader(key, String(value));
                        }
                    }
                }
                // 防死连接复用（回炉版 spec 第 1 节；llm-stream-native §7 条件化）：
                // 置于 headers 之后 = 覆盖用户 provider.headers 的同名头，强制
                // 生效。OkHttp 尊重请求侧 Connection: close（CallServerInterceptor →
                // noNewExchangesOnConnection），连接用完即废不回池——「上一次流留下的
                // （可能已静默死亡的）连接」不再被下一次请求复用。h2 下该头被协议剥离
                // （无害），黑洞由 xhr.timeout 兜底。
                // 条件化（spec §7）落地形态：native 分支不设 close 以保留连接复用，
                // 回落 XHR 才设。本分支只在 registered transport 缺席时执行，故此处
                // 无条件设置——native 注册态根本不进这里，等价于原
                // `!usedRegisteredTransport` 判断（该判断在此恒真，已按 core-transport Q2 简化掉）。
                xhr.setRequestHeader('Connection', 'close');
                xhr.send(init.body ?? null);
            } else {
                /** fetch 分支：Desktop/CLI（流式 body 可用）与未注册 native 的非 RN 环境。 */
                const fetchFn = p.fetchFn ?? globalThis.fetch;

                // 组合自有 controller：用户 AbortSignal（停止生成）转发进来；公共层
                // 超时也经它主动断流。用户取消语义不变——signal abort →
                // controller.abort → fetch/reader 抛 AbortError → 上抛（与直接传
                // signal 等价）。
                const controller = new AbortController();
                if (signal != null) {
                    if (signal.aborted) {
                        controller.abort();
                    } else {
                        signal.addEventListener('abort', () => controller.abort(), { once: true });
                    }
                }
                ctx.abortStream = controller.abort.bind(controller);

                const dispatchState = SseDispatch.createState();

                // 整调用预算已移除：fetch 分支不开任何超时定时器，挂死的连接由用户手动终止（signal → controller.abort）。

                // 流式主体收进具名异步函数（iife 门禁不许内联定义即调用）：Promise 执行器是
                // 同步壳，声明提升、由末尾 void 触发；闭包捕获（fetchFn/ctx/SsePostSettle
                // 收口）不变，语义与原 IIFE 逐字一致。
                async function runFetchStream(): Promise<void> {
                    try {
                        const response = await fetchFn(url, { ...init, signal: controller.signal });
                        const checked = await HttpUtil.assertOk(response, providerId);
                        if (!checked.ok) {
                            SsePostSettle.rejectOnce(ctx, reject, checked.error);
                            return;
                        }

                        if (response.body == null) {
                            const contentType = response.headers.get('content-type') ?? 'none';
                            // SSE transport 的失败通道是 Promise reject（与文件内其余错误路径同款）：
                            // transport 边界不返 Result，AppError 经 rejectOnce 上行，由 adapter 收口。
                            const detail = `Empty streaming response body (HTTP ${response.status}, content-type: ${contentType}). This environment does not support fetch stream bodies.`;
                            SsePostSettle.rejectOnce(ctx, reject, new AppError('PROVIDER_HTTP_ERROR', { detail, providerId }));
                            return;
                        }

                        logSse(logTag, 'fetch stream start', {
                            status: response.status,
                            contentType: response.headers.get('content-type'),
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
                            SsePostSettle.noteActivity(ctx, chunk.length);
                            SseDispatch.dispatchChunk(chunk, dispatchState, onChunk, (bytes) => logSse(logTag, 'fetch first chunk', { bytes }));
                        }

                        SsePostSettle.resolveOnce(ctx, resolve, {
                            status: response.status,
                            contentType: response.headers.get('content-type'),
                        });
                    } catch (error) {
                        if (ctx.settled) {
                            // 公共层已以超时错误 settle：controller.abort() 导致的 AbortError
                            // 在此丢弃，不让它顶替/竞态超时错误。
                            return;
                        }
                        SsePostSettle.rejectOnce(ctx, reject, error instanceof Error ? error : new Error(String(error)));
                    }
                }
                void runFetchStream();
            }
        }).then(() => undefined);
    }
}
