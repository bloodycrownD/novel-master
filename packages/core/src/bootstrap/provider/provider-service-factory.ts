/**
 * Provider service factories.
 *
 * @module service/provider/provider-service-factory
 */

import type { TdbcConnection } from "@/infra/tdbc/ports/connection.port.js";
import type { SecretStore } from "@/domain/model/sksp/secret-store.js";
import { SqliteProviderRepository } from "@/domain/repo/provider/impl/sqlite-provider.repository.js";
import { KkvModelSuggestionRepository } from "@/domain/repo/provider/impl/kkv-model-suggestion.repository.js";
import { SqliteSavedModelRepository } from "@/domain/repo/provider/impl/sqlite-saved-model.repository.js";
import { createKkvService } from "@/bootstrap/kkv/create-kkv-service.js";
import { DefaultProviderService } from "@/service/provider/impl/provider.service.js";
import { DefaultProviderModelService } from "@/service/provider/impl/provider-model.service.js";
import { DefaultModelRequestService } from "@/service/provider/impl/model-request.service.js";
import { DefaultModelRetryPolicyService } from "@/service/provider/impl/model-retry-policy.service.js";
import type { ProviderService } from "@/service/provider/port/provider.port.js";
import type { ProviderModelService } from "@/service/provider/port/provider-model.port.js";
import type { ModelRequestService } from "@/service/provider/port/model-request.port.js";
import type { ModelRetryPolicyService } from "@/service/provider/port/model-retry-policy.port.js";

export interface ProviderServiceBundle {
    readonly providers: ProviderService;
    readonly providerModels: ProviderModelService;
    readonly modelRequests: ModelRequestService;
    readonly providerRepo: SqliteProviderRepository;
    readonly savedModelRepo: SqliteSavedModelRepository;
}

export const ProviderServiceFactory = {
    /**
   * Creates provider, model, and request services.
   *
   * @param conn - Open connection after {@link NovelMasterBootstrap.bootstrap}
   * @param secretStore - SKSP composite store
   */
    create(conn: TdbcConnection, secretStore: SecretStore): ProviderServiceBundle {
        const providerRepo = new SqliteProviderRepository(conn);
        const kkv = createKkvService(conn);
        const suggestionRepo = new KkvModelSuggestionRepository(kkv);
        const savedRepo = new SqliteSavedModelRepository(conn);

        const providers = new DefaultProviderService({
            providers: providerRepo,
            suggestions: suggestionRepo,
            savedModels: savedRepo,
            secretStore,
        });

        const retryPolicies = ProviderServiceFactory.createRetryPolicy(conn);

        const providerModels = new DefaultProviderModelService({
            providers,
            providerRepo,
            suggestions: suggestionRepo,
            savedModels: savedRepo,
            secretStore,
        });

        const modelRequests = new DefaultModelRequestService({
            providers: providerRepo,
            savedModels: savedRepo,
            secretStore,
            retryPolicies,
        });

        return {
            providers,
            providerModels,
            modelRequests,
            providerRepo,
            savedModelRepo: savedRepo,
        };
    },

    /**
     * Creates model retry policy storage on KKV module `nm-model-retry`.
     * nm-style: keep-public — 装配步骤按依赖命名，主流程读起来是「取策略 → 造请求服务」；模型请求测试也直接取这一步。
     */
    createRetryPolicy(conn: TdbcConnection): ModelRetryPolicyService {
        const kkv = createKkvService(conn);
        return new DefaultModelRetryPolicyService(kkv);
    },
} as const;