/**
 * Default {@link DefaultModelRetryPolicyService} backed by internal KKV。
 *
 * KKV key: `policy`
 *
 * @module domain/manager/provider/model-retry-policy.manager
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { ModelRetryPolicy } from "@/internal/domain/model/provider/model-retry-policy.js";

/** KKV module for global model retry policy (provider transient failures). */
const MODULE = "nm-model-retry";
const KEY = "policy";

/**
 * Reads the persisted retry policy from novel.db KKV（登记表 `retryPolicy` 行体）：
 * 依赖构造参数改取值属性（对象装配拍板②），kkv 行在用的时候才取。
 */
export class DefaultModelRetryPolicyService {
    private get kkv() { return CoreContainer.get("kkvService"); }

    /** nm-style: keep-public — DefaultModelRetryPolicyService 读口；DefaultModelRequestService 单点消费。 */
    async getPolicy(): Promise<Result<ModelRetryPolicy | null, AppError>> {
        const raw = await this.kkv.get(MODULE, KEY);
        if (!raw.ok) {
            if (AppErrorOps.is(raw.error, "KKV_NOT_FOUND")) {
                return Result.ok(null);
            }
            return Result.err(raw.error);
        }
        try {
            const parsed = JSON.parse(raw.value) as Partial<ModelRetryPolicy>;
            const policy: ModelRetryPolicy = {
                maxRetries: Number(parsed.maxRetries),
                baseDelayMs: Number(parsed.baseDelayMs),
                maxDelayMs: Number(parsed.maxDelayMs),
                jitterRatio: Number(parsed.jitterRatio),
            };
            // Treat invalid stored values as "unset" to avoid bricking requests.
            const policyInvalid = !Number.isFinite(policy.maxRetries) || policy.maxRetries < 0 || !Number.isFinite(policy.baseDelayMs) || policy.baseDelayMs < 0 || !Number.isFinite(policy.maxDelayMs) || policy.maxDelayMs < 0 || policy.maxDelayMs < policy.baseDelayMs || !Number.isFinite(policy.jitterRatio) || policy.jitterRatio < 0 || policy.jitterRatio > 1;
            return Result.ok(policyInvalid ? null : policy);
        } catch {
            return Result.ok(null);
        }
    }
}
