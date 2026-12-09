/**
 * Provider service factories.
 *
 * @module service/provider/provider-service-factory
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { SecretStore } from "@/internal/domain/model/sksp/secret-store.js";
import { SqliteProviderRepository } from "@/internal/domain/repo/provider/impl/sqlite-provider.repository.js";
import { KkvModelSuggestionRepository } from "@/internal/domain/repo/provider/impl/kkv-model-suggestion.repository.js";
import { SqliteSavedModelRepository } from "@/internal/domain/repo/provider/impl/sqlite-saved-model.repository.js";
import { createKkvService } from "@/api/factory/kkv/create-kkv-service.js";
import { ProviderManager } from "@/internal/domain/manager/provider/provider.manager.js";
import { DefaultProviderModelService } from "@/api/service/provider/impl/provider-model.service.js";
import { DefaultModelRequestService } from "@/internal/domain/manager/provider/model-request.manager.js";
import { DefaultModelRetryPolicyService } from "@/internal/domain/manager/provider/model-retry-policy.manager.js";
import type { ProviderService } from "@/api/service/provider/port/provider.port.js";
import type { ProviderModelService } from "@/api/service/provider/port/provider-model.port.js";
import type { ModelRequestService } from "@/api/service/provider/port/model-request.port.js";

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
   * @param deps.conn - Open connection after {@link NovelMasterBootstrap.init}
   * @param deps.secretStore - SKSP composite store
   */
    create({ conn, secretStore }: { readonly conn: TdbcConnection; readonly secretStore: SecretStore }): ProviderServiceBundle {
        const providerRepo = new SqliteProviderRepository(conn);
        const kkv = createKkvService({ conn });
        const suggestionRepo = new KkvModelSuggestionRepository(kkv);
        const savedRepo = new SqliteSavedModelRepository(conn);

        const providers = new ProviderManager({
            providers: providerRepo,
            suggestions: suggestionRepo,
            savedModels: savedRepo,
            secretStore,
        });

        const retryPolicies = ProviderServiceFactory.createRetryPolicy({ conn });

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
    createRetryPolicy({ conn }: { readonly conn: TdbcConnection }): DefaultModelRetryPolicyService {
        const kkv = createKkvService({ conn });
        return new DefaultModelRetryPolicyService(kkv);
    },
} as const;