/**
 * Default {@link ModelRetryPolicyService} backed by internal KKV（变更点 4：进 manager/provider）。
 *
 * KKV key: `policy`
 *
 * @module domain/manager/provider/model-retry-policy.service
 */

import { AppError, AppErrorOps } from "@/internal/errors/app-error.js";
import { Result } from "@/internal/errors/either.js";
import type { KkvService } from "@/internal/domain/model/kkv/kkv.js";
import type { ModelRetryPolicy, ModelRetryPolicyService } from "../port.js";

/** KKV module for global model retry policy (provider transient failures). */
const MODULE = "nm-model-retry";
const KEY = "policy";

/** 重试策略校验失败的统一错误（PROVIDER_INVALID_ARGUMENT，detail 带字段原因）。 */
const invalidPolicy = (message: string): Result<never, AppError<"PROVIDER_INVALID_ARGUMENT">> => Result.err(new AppError("PROVIDER_INVALID_ARGUMENT", { detail: `Invalid retry policy: ${message}` }));

function validatePolicy(input: ModelRetryPolicy): Result<void, AppError<"PROVIDER_INVALID_ARGUMENT">> {
    if (!Number.isFinite(input.maxRetries) || input.maxRetries < 0) {
        return invalidPolicy("maxRetries must be >= 0");
    }
    if (!Number.isFinite(input.baseDelayMs) || input.baseDelayMs < 0) {
        return invalidPolicy("baseDelayMs must be >= 0");
    }
    if (!Number.isFinite(input.maxDelayMs) || input.maxDelayMs < 0) {
        return invalidPolicy("maxDelayMs must be >= 0");
    }
    if (input.maxDelayMs < input.baseDelayMs) {
        return invalidPolicy("maxDelayMs must be >= baseDelayMs");
    }
    if (!Number.isFinite(input.jitterRatio) || input.jitterRatio < 0 || input.jitterRatio > 1) {
        return invalidPolicy("jitterRatio must be in [0, 1]");
    }
    return Result.ok<void>(undefined);
}

/** Persists retry policy in novel.db KKV. */
export class DefaultModelRetryPolicyService implements ModelRetryPolicyService {
    constructor(private readonly kkv: KkvService) {}

    /** nm-style: keep-public — ModelRetryPolicyService 端口读口；DefaultModelRequestService 单点消费。 */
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
            const valid = validatePolicy(policy);
            // Treat invalid stored values as "unset" to avoid bricking requests.
            return Result.ok(valid.ok ? policy : null);
        } catch {
            return Result.ok(null);
        }
    }

    /**
   * 校验失败（`validatePolicy` 的 `Result.err`）原样接力，由上层决定提示。
   *
   * nm-style: keep-public — ModelRetryPolicyService 端口写口（public/provider 类型面）；实现类必须提供，撤方法需同步改端口与 public barrel（跨分片）。
   */
    async setPolicy(policy: ModelRetryPolicy): Promise<Result<void, AppError>> {
        const valid = validatePolicy(policy);
        if (!valid.ok) return Result.err(valid.error);
        // WHY: serialized config must be stable across runtimes (CLI/mobile); JSON is the boundary.
        await this.kkv.set(MODULE, KEY, JSON.stringify(policy));
        return Result.ok(undefined);
    }

    /**
   * `KKV_NOT_FOUND` 幂等归一为成功；其余 KKV 失败经 `Result.err` 原样接力。
   *
   * nm-style: keep-public — ModelRetryPolicyService 端口清口；实现类必须提供，生产暂无调用，撤方法需同步改端口（跨分片）。
   */
    async clearPolicy(): Promise<Result<void, AppError>> {
        const deleted = await this.kkv.delete(MODULE, KEY);
        if (!deleted.ok && !AppErrorOps.is(deleted.error, "KKV_NOT_FOUND")) return deleted;
        return Result.ok(undefined);
    }
}
