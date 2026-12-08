/**
 * Default {@link DefaultModelRetryPolicyService} backed by internal KKV（变更点 4：进 manager/provider）。
 *
 * KKV key: `policy`
 *
 * @module domain/manager/provider/model-retry-policy.manager
 */

import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { KkvService } from "@/internal/domain/model/kkv/kkv.js";
import type { ModelRetryPolicy } from "@/internal/domain/model/provider/model-retry-policy.js";

/** KKV module for global model retry policy (provider transient failures). */
const MODULE = "nm-model-retry";
const KEY = "policy";

/** Reads the persisted retry policy from novel.db KKV. */
export class DefaultModelRetryPolicyService {
    constructor(private readonly kkv: KkvService) {}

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
