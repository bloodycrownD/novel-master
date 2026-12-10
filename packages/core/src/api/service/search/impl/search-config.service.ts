/**
 * Default search config service（service-rules §4.1 新类）：持有核心管理器
 * `SearchConfig.createStore` 装配的 store，12 方法逐字转调——方法名与签名与
 * store 完全一致（readConfig / resolveEngineChain / saveEngineKey /
 * clearEngineKey / setEnabled / setEngineBaseUrl / setEngineOrder /
 * createCustomEngine / updateCustomEngine / deleteCustomEngine /
 * updatePresetOverride / resetPresetOverride），两端 handler 与 deps 调用点
 * 零改动。
 *
 * @module api/service/search/impl/search-config.service
 */

import { SearchConfig, type SearchConfigDeps } from "@/internal/domain/manager/tool/search/search-config.manager.js";
import type { CreateCustomEngineInput, SearchConfigStore, UpdateCustomEngineInput } from "@/api/model/search/search-config-store.js";
import type { SearchEngineTemplate } from "@/api/model/search/search-engine-template.js";
import type { SearchConfigService } from "../port/search-config.port.js";

/** 搜索引擎配置服务（持 store；两端 runtime 装配点各调一次工厂）。 */
export class DefaultSearchConfigService implements SearchConfigService {
    private readonly store: SearchConfigStore;

    constructor(deps: SearchConfigDeps) {
        this.store = SearchConfig.createStore(deps);
    }

    readConfig() {
        return this.store.readConfig();
    }

    resolveEngineChain(inputEngine?: string) {
        return this.store.resolveEngineChain(inputEngine);
    }

    saveEngineKey(engineId: string, apiKey: string) {
        return this.store.saveEngineKey(engineId, apiKey);
    }

    clearEngineKey(engineId: string) {
        return this.store.clearEngineKey(engineId);
    }

    setEngineOrder(order: readonly string[]) {
        return this.store.setEngineOrder(order);
    }

    setEnabled(engineId: string, on: boolean) {
        return this.store.setEnabled(engineId, on);
    }

    setEngineBaseUrl(engineId: string, baseUrl: string) {
        return this.store.setEngineBaseUrl(engineId, baseUrl);
    }

    createCustomEngine(input: CreateCustomEngineInput) {
        return this.store.createCustomEngine(input);
    }

    updateCustomEngine(engineId: string, input: UpdateCustomEngineInput) {
        return this.store.updateCustomEngine(engineId, input);
    }

    deleteCustomEngine(engineId: string) {
        return this.store.deleteCustomEngine(engineId);
    }

    updatePresetOverride(engineId: string, patch: Partial<SearchEngineTemplate>) {
        return this.store.updatePresetOverride(engineId, patch);
    }

    resetPresetOverride(engineId: string) {
        return this.store.resetPresetOverride(engineId);
    }
}
