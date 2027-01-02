import { Completed } from "@/api/common/errors/outcome.js";
import type { Outcome } from "@/api/common/errors/outcome.js";

/**
 * 在途请求：结果从这里等，终止从这里发。
 *
 * 发请求的一方在内部持有取消信号，通过它把终止权交出来；调用方只拿业务参数发起，
 * 不接触信号。`abort()` 是真按下信号：活在下一个检查点自己停下，结果那时才落定——
 * 不赛跑着先交「已取消」，也不留后台残余的活。需要共享的在途请求（同一个操作重复发起
 * 返回同一份）由发请求的一方自己记。写法见 `.agents/skills/nm-inflight-rule`。
 *
 * @module api/common/cancel/in-flight-request
 */

export interface InFlightRequest<T> {
    /** 请求结束时落定：成功、被中断、被替换、失败四个分支平级。 */
    readonly result: Promise<Outcome<T>>;
    /** 终止请求；请求已结束时调用没有任何效果。 */
    abort(): void;
}

/** 能按停的句柄：在途请求本身就满足；登记表里存的就是它。 */
export type AbortHandle = Pick<InFlightRequest<unknown>, "abort">;

/**
 * 边干边出增量的在途请求（流式）：在途请求之上多一个取增量的口。结果只从 `result` 等，增量用 `next()` 逐个取，
 * 请求落定（含被按停）时取完；等待中的 `next()` 在那一刻立刻结束，不干等。
 */
export interface InFlightStream<T, E> extends InFlightRequest<T> {
    next(): Promise<IteratorResult<E>>;
}

/** 在途请求的构造入口。会取消的工作各自建控制器、交自己的 `{ result, abort }`，不在这里做通用封装。 */
export const InFlightRequest = {
    /** 把一个停不了的活包成在途请求的形状：结果原样完成，`abort()` 是空实现（如实表示「我停不了」）。 */
    wrap<T>(result: T | Promise<T>): InFlightRequest<T> {
        return { result: Promise.resolve(result).then((value) => new Completed(value)), abort: () => {} };
    },
};
