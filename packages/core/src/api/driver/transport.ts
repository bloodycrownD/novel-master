/**
 * 网络传输驱动契约（`@novel-master/core/driver/transport`）：非流式 `fetch`
 * 与流式 `postSse` 两个能力。桌面端 fetch 版、手机端原生优先回落 XHR 版各自
 * 实现，两端启动装配期经 {@link TransportRegistry} 登记给核心包的大模型协议
 * 服务用（driver-system spec A.1/A.6）。
 *
 * 未登记时的兜底在消费侧：非流式请求照旧用运行环境自带的全局 `fetch`，流式
 * 请求断言报错「网络传输驱动没有登记」——核心包不自带任何一条流式实现。
 *
 * 本文件只许引用 api/common（spec 0/A.4：驱动出口只放端口和登记入口，不放
 * 任何具体实现）。
 *
 * @module api/driver/transport
 */

import type { FetchFn } from "@/api/common/net/http-util.js";

/** SSE 文本增量回调形态（UTF-8 解码后的文本 chunk，只搬字节不认协议）。 */
export type SseByteHandler = (chunk: string) => void;

/** {@link HttpTransport.postSse} 的参数对象（>4 参收口）：原 PostSseOptions 字段展平，providerId 同对象并列。 */
export type SsePostParams = {
    readonly url: string;
    readonly init: RequestInit;
    /** UTF-8 解码后的文本增量回调（只搬字节不认协议）。 */
    readonly onChunk: SseByteHandler;
    /** 服务商 id（错误构造与日志归因用）。 */
    readonly providerId?: string;
    readonly fetchFn?: FetchFn;
    readonly signal?: AbortSignal;
    readonly logTag?: string;
};

/**
 * 传输超时错误：`postSse` / `fetch` 实现在自身超时到点抛出（如旧版安装包的
 * Kotlin 默认 600s callTimeout）。消费侧按 `name === "LlmSseTimeoutError"` 或
 * `kind === "timeout"` 识别——两种判据都满足，与原 `SseTransport` 超时契约
 * 逐字一致，旧版原生 wrapper 只带 name 的错误形态照常被识别。
 */
export class TransportTimeoutError extends Error {
    /** 超时类别标记（消费侧判据之二；与识别契约的 `kind === "timeout"` 对应）。 */
    readonly kind = "timeout";

    constructor(message: string) {
        super(message);
        this.name = "LlmSseTimeoutError";
    }
}

/**
 * 网络传输驱动端口（driver-system spec A.6）：每个平台一条实现，核心包的
 * 大模型协议服务经 {@link TransportRegistry.get} 取用，对外接口里不出现
 * 具体实现。
 *
 * - `fetch`：非流式请求，全局 fetch 同形。
 * - `postSse`：HTTP 2xx 流结束 resolve；非 2xx / 网络失败 reject（ProviderError
 *   形态或 transport 自有错误）；响应数据以 UTF-8 解码后的文本增量经
 *   `params.onChunk` 投递（只搬字节不认协议，SSE 帧解析留在 core）。
 *   abort 语义走 `params.signal`：signal abort 后实现应停止投递并 reject
 *   （AbortError 形态或等价）；用户取消抛出的错误原样上抛，与
 *   `RequestAbort.isAborted` 判据链路兼容。
 *   超时契约：实现自身超时到点抛 {@link TransportTimeoutError}（或 name 为
 *   `"LlmSseTimeoutError"`、携带 `kind === "timeout"` 字段的等价 Error）。
 */
export interface HttpTransport {
    /** 驱动名（与其它驱动端口的 `name` 成员同款，登记表键）。 */
    readonly name: string;
    /** 非流式请求：全局 fetch 同形。 */
    readonly fetch: FetchFn;
    /** 流式请求：POST 并按片投递 UTF-8 解码后的 SSE 文本。 */
    postSse(params: SsePostParams): Promise<void>;
}

/** 传输登记槽（模块内 holder，对象管理）：真实注册位。 */
const transportSlot = {
    registered: undefined as HttpTransport | undefined,
};

/**
 * 网络传输驱动登记入口（driver-system spec 0：驱动登记表就是一个导出常量，
 * 不进服务登记表）。两端启动装配期各自登记自己的实现（桌面端同步先登记，
 * 手机端照旧延后到 `setTimeout(0)`）；传 `undefined` 注销——注销后消费侧
 * 回落全局 `fetch` 兜底（非流式）/ 断言报错（流式）。
 */
export const TransportRegistry = {
    /** 登记传输实现；传 `undefined` 注销。 */
    register(transport: HttpTransport | undefined): void {
        transportSlot.registered = transport;
    },

    /** 取已登记的传输实现；没登记返回 `undefined`。 */
    get(): HttpTransport | undefined {
        return transportSlot.registered;
    },

    /** @internal 仅测试用：清空登记位。 */
    clear(): void {
        transportSlot.registered = undefined;
    },
} as const;
