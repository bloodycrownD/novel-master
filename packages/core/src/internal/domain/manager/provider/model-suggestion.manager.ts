/**
 * 模型建议管理器：拉取到的服务商模型建议缓存的读写与清理。
 *
 * @module domain/manager/provider/model-suggestion.manager
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { ModelSuggestion } from "@/internal/domain/model/provider/model-suggestion.js";

export class ModelSuggestionManager extends BaseManager {
    protected readonly row = "modelSuggestionManager";

    private get suggestionRepository() { return this.container.get("kkvModelSuggestionRepository"); }
    private get providerManager() { return this.container.get("providerManager"); }

    /** 读某服务商的模型建议；服务商不存在报 PROVIDER_NOT_FOUND。 */
    async queryByProviderId(providerId: string): Promise<Result<ModelSuggestion[], AppError>> {
        const provider = await this.providerManager.queryById(providerId);
        if (!provider.ok) {
            return Result.err(provider.error);
        }
        return this.suggestionRepository.queryByProviderId(providerId);
    }

    upsert(suggestion: ModelSuggestion): Promise<Result<void, AppError>> {
        return this.suggestionRepository.upsert(suggestion);
    }

    updateStaleByProviderId(providerId: string, seen: ReadonlySet<string>): Promise<Result<void, AppError>> {
        return this.suggestionRepository.updateStaleByProviderId(providerId, seen);
    }

    deleteByProviderId(providerId: string): Promise<Result<void, AppError>> {
        return this.suggestionRepository.deleteByProviderId(providerId);
    }
}
