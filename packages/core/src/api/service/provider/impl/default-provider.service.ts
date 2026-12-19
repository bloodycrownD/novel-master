/**
 * Provider 配置服务：逐方法转调 ProviderManager。
 *
 * @module service/provider/impl/default-provider.service
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { LlmProvider } from "@/api/model/provider/provider.js";
import type { CreateProviderInput, EditProviderPatch, ProviderListItem } from "@/internal/domain/model/provider/provider-service-types.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { ProviderService } from "../port/provider.port.js";

export class DefaultProviderService implements ProviderService {
    private get providerManager() { return CoreContainer.get("providerManager"); }

    list(): Promise<Result<ProviderListItem[], AppError>> {
        return this.providerManager.queryAll();
    }

    get(id: string): Promise<Result<LlmProvider, AppError>> {
        return this.providerManager.queryById(id);
    }

    create(input: CreateProviderInput): Promise<Result<LlmProvider, AppError>> {
        return this.providerManager.insert(input);
    }

    edit(id: string, patch: EditProviderPatch): Promise<Result<LlmProvider, AppError>> {
        return this.providerManager.updateById(id, patch);
    }

    delete(id: string): Promise<Result<void, AppError>> {
        return this.providerManager.deleteById(id);
    }

    queryApiKeyByProviderId(id: string): Promise<Result<string | null, AppError>> {
        return this.providerManager.queryApiKeyByProviderId(id);
    }
}
