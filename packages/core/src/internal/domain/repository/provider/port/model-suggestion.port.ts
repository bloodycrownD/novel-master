import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { ModelSuggestion } from "../../../model/provider/model-suggestion.js";

/** 模型建议仓储端口（KKV 建议缓存）。 */
export interface ModelSuggestionPort {
    /** 读某服务商的全部模型建议。 */
    queryByProviderId(providerId: string): Promise<Result<ModelSuggestion[], AppError>>;

    /** 按 vendorModelId 写入或更新一条建议。 */
    upsert(suggestion: ModelSuggestion): Promise<Result<void, AppError>>;

    /** 把某服务商下不在 seen 里的建议标为 stale，并把 seen 里的建议补进缓存。 */
    updateStaleByProviderId(providerId: string, seen: ReadonlySet<string>): Promise<Result<void, AppError>>;

    /** 删除某服务商的全部建议；`KKV_NOT_FOUND` 幂等归一为成功。 */
    deleteByProviderId(providerId: string): Promise<Result<void, AppError>>;
}
