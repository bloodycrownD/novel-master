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
import { SessionKkvServiceFactory } from "@/api/factory/session-kkv/create-session-kkv-service.js";
import { ProviderManager } from "@/internal/domain/manager/provider/provider.manager.js";
import { ProviderModelManager } from "@/internal/domain/manager/provider/provider-model.manager.js";
import { AbortRegistryFactory } from "@/internal/domain/component/abort/abort-registry.js";
import { DefaultPersistentState } from "@/internal/domain/repo/persistent-state/impl/persistent-state.repository.js";
import { DefaultProviderModelService } from "@/api/service/provider/impl/provider-model.service.js";
import { DefaultProviderService } from "@/api/service/provider/impl/default-provider.service.js";
import { DefaultModelRequestService } from "@/internal/domain/manager/provider/model-request.manager.js";
import { DefaultModelRetryPolicyService } from "@/internal/domain/manager/provider/model-retry-policy.manager.js";
import type { ProviderService } from "@/api/service/provider/port/provider.port.js";
import type { ProviderModelService } from "@/api/service/provider/port/provider-model.port.js";
import type { ModelRequestService } from "@/api/service/provider/port/model-request.port.js";
import type { ModelRetryPolicyService } from "@/api/service/provider/port/model-retry-policy.port.js";

export interface ProviderServiceBundle {
    readonly providers: ProviderService;
    readonly providerModels: ProviderModelService;
    readonly modelRequests: ModelRequestService;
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

        const providerManager = new ProviderManager({
            providers: providerRepo,
            suggestions: suggestionRepo,
            savedModels: savedRepo,
            secretStore,
        });

        // 裁决⑥（service-rules §5.2）：工厂交付门面实例，应用拿到的是服务接口；
        // 管理器继续供核心内部链直用。§4.1：仓储不再出厂——bundle 撤
        // providerRepo/savedModelRepo 字段（消费方改经服务成员，见 spec §4.1 savedModelRepo 行）。
        const providers = new DefaultProviderService(providerManager);

        const retryPolicies = ProviderServiceFactory.createRetryPolicy({ conn });

        // R19/§5.3 编排管理器（provider-model.manager）：选择器行、设默认、设置更新三段。
        // state 须带 sessionKkv（setCurrentModelId 的 invalidatesPromptTokens 副作用依赖
        // 会话 KKV）——装配式与 PersistentStateFactory 同款，核心内部自建。
        const state = new DefaultPersistentState(createKkvService({ conn }), SessionKkvServiceFactory.create({ conn }));
        const providerModelManager = new ProviderModelManager({
            providers: providerManager,
            savedModels: savedRepo,
            state,
        });

        const providerModels = new DefaultProviderModelService({
            providers: providerManager,
            suggestions: suggestionRepo,
            savedModels: savedRepo,
            secretStore,
            // 取消登记表（裁决②收进核心）：工厂内部构造，两端 runtime 不再持有。
            abortRegistry: AbortRegistryFactory.create(),
            providerModelManager,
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
        };
    },

    /**
     * Creates model retry policy storage on KKV module `nm-model-retry`.
     * nm-style: keep-public — 装配步骤按依赖命名，主流程读起来是「取策略 → 造请求服务」；模型请求测试也直接取这一步。
     */
    createRetryPolicy({ conn }: { readonly conn: TdbcConnection }): ModelRetryPolicyService {
        const kkv = createKkvService({ conn });
        return new DefaultModelRetryPolicyService(kkv);
    },
} as const;