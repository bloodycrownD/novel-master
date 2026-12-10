/**
 * Provider model 重试策略窄契约（service-rules §5.4「工厂只返回服务接口」）：
 * 实现类 `DefaultModelRetryPolicyService` 本体留在 manager 层
 * （model-retry-policy.manager.ts，KKV module `nm-model-retry`），
 * `ProviderServiceFactory.createRetryPolicy` 返回标注改本端口。
 *
 * @module api/service/provider/port/model-retry-policy.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { ModelRetryPolicy } from "@/internal/domain/model/provider/model-retry-policy.js";

export interface ModelRetryPolicyService {
    /** 读持久化重试策略；未设置或存量值非法回 `null`（请求侧按缺省策略走）。 */
    getPolicy(): Promise<Result<ModelRetryPolicy | null, AppError>>;
}