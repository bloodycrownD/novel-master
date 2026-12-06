/**
 * Model retry policy storage port 契约本体（对外服务接口；策略数据类型在
 * `domain/model/provider/model-retry-policy`）。
 *
 * @module service/provider/port/model-retry-policy.port
 */

import type { ModelRetryPolicy } from "@/domain/model/provider/model-retry-policy.js";
import type { AppError } from "@/errors/app-error.js";
import type { Result } from "@/errors/either.js";

/** 数据类型统一自 model 转出（既有导入路径不变）。 */
export type { ModelRetryPolicy } from "@/domain/model/provider/model-retry-policy.js";

export interface ModelRetryPolicyService {
    /**
   * Returns current retry policy, or null when unset (caller uses defaults);
   * 读失败走 `Result.err(AppError)`，存量坏值按既有口径视为未设置（null）。
   */
    getPolicy(): Promise<Result<ModelRetryPolicy | null, AppError>>;

    /**
   * Persists retry policy. Validation lives in the service impl:
   * 校验失败走 `Result.err(AppError)`；未知异常仍走 throw。
   */
    setPolicy(policy: ModelRetryPolicy): Promise<Result<void, AppError>>;

    /**
   * Clears persisted policy (falls back to defaults); `KKV_NOT_FOUND` 幂等归一为成功。
   */
    clearPolicy(): Promise<Result<void, AppError>>;
}
