import { Completed } from "@/api/common/errors/outcome.js";
import type { Outcome } from "@/api/common/errors/outcome.js";

/**
 * 在途请求：结果从这里等，终止从这里发。
 *
 * 发请求的一方在内部持有取消信号，通过它把终止权交出来；调用方只拿业务参数发起，
 * 不接触信号。同一个操作重复发起时返回同一个在途请求。
 *
 * @module api/common/cancel/in-flight-request
 */

export interface InFlightRequest<T> {
    /** 请求结束时落定：成功、被中断、被替换、失败四个分支平级。 */
    readonly result: Promise<Outcome<T>>;
    /** 终止请求；请求已结束时调用没有任何效果。 */
    abort(): void;
}

/** 不需要取消的工作直接包成在途请求：结果原样完成，abort() 没有任何效果。 */
// nm-style: keep-bare — 无状态纯函数按负责人偏好写裸函数（同 validateJsonSchema，2026-12-29）。
export function completedRequest<T>(result: T | Promise<T>): InFlightRequest<T> {
    return { result: Promise.resolve(result).then((value) => new Completed(value)), abort: () => {} };
}
