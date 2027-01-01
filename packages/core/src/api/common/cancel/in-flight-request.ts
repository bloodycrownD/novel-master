import { Completed } from "@/api/common/errors/outcome.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import { assert } from "@/api/common/util/assert.js";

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

/** 在途请求的构造入口。会取消的工作各自建控制器、交自己的 `{ result, abort }`，不在这里做通用封装。 */
export const InFlightRequest = {
    /** 不需要取消的工作直接包成在途请求：结果原样完成，abort() 没有任何效果。 */
    completed<T>(result: T | Promise<T>): InFlightRequest<T> {
        return { result: Promise.resolve(result).then((value) => new Completed(value)), abort: () => {} };
    },
    /** 等一个不会按停的在途请求：只认完成分支，落成其余分支是被违约，按不变量断言。 */
    async completedValue<T>(request: InFlightRequest<T>): Promise<T> {
        const outcome = await request.result;
        assert(outcome.kind === "completed", "[invariant] in-flight request settled without completing although the caller never aborts");
        return outcome.value;
    },
};
