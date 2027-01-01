/**
 * 测试助手：等一个测试自己从不按停的在途请求，取出完成分支的值。
 * 生产代码里没有这个成员（在途请求上只留 `completed`）；测试要拆壳时用本助手，别各写各的。
 *
 * @module test/helpers/in-flight-value
 */

import assert from "node:assert/strict";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";

export async function completedValue<T>(request: InFlightRequest<T>): Promise<T> {
    const outcome = await request.result;
    assert.equal(outcome.kind, "completed");
    if (outcome.kind !== "completed") {
        throw new Error("unreachable");
    }
    return outcome.value;
}
