/**
 * Default search config service（service-rules §4.1 新类）：持有核心管理器
 * `SearchConfig.createStore` 装配的 store，12 方法逐字转调——方法名与签名与
 * store 完全一致（readConfig / resolveEngineChain / saveEngineKey /
 * clearEngineKey / setEnabled / setEngineBaseUrl / setEngineOrder /
 * createCustomEngine / updateCustomEngine / deleteCustomEngine /
 * updatePresetOverride / resetPresetOverride），两端 handler 与 deps 调用点
 * 零改动。
 *
 * 对象装配（拍板②）：登记表 searchConfig 行体 `() => new DefaultSearchConfigService()`，
 * kkv / secretStore 在用的时候才经取值属性取；store 是无状态闭包面（读归一与链
 * 解析复用模块纯函数，逐调用透传 kkv / secretStore），每次现取与原行装配同代一致。
 *
 * @module api/service/search/impl/search-config.service
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import { SearchConfig, type SearchConfigStore } from "@/internal/domain/manager/tool/search/search-config.manager.js";
import type { CreateCustomEngineInput, UpdateCustomEngineInput } from "@/api/model/search/search-config-store.js";
import type { SearchEngineTemplate } from "@/api/model/search/search-engine-template.js";
import type { SearchConfigService } from "../port/search-config.port.js";

/** 搜索引擎配置服务（持 store；实例经登记表 searchConfig 行取）。 */
export class DefaultSearchConfigService implements SearchConfigService {
    /** store 是无状态闭包面（读归一与链解析复用模块纯函数，逐调用透传 secretStore），按依赖参现造——createStore 带装配参数、登记表行体只会 new 不带参数，故不登记行；每次现造与原行装配同代一致。kkv 由 manager 经取值属性取登记行（与原行装配同代同一实例）。 */
    private store(): SearchConfigStore { return SearchConfig.createStore({ secretStore: CoreContainer.get("compositeSecretStore") }); }

    readConfig() {
        return this.store().readConfig();
    }

    resolveEngineChain(inputEngine?: string) {
        return this.store().resolveEngineChain(inputEngine);
    }

    saveEngineKey(engineId: string, apiKey: string) {
        return this.store().saveEngineKey(engineId, apiKey);
    }

    clearEngineKey(engineId: string) {
        return this.store().clearEngineKey(engineId);
    }

    setEngineOrder(order: readonly string[]) {
        return this.store().setEngineOrder(order);
    }

    setEnabled(engineId: string, on: boolean) {
        return this.store().setEnabled(engineId, on);
    }

    setEngineBaseUrl(engineId: string, baseUrl: string) {
        return this.store().setEngineBaseUrl(engineId, baseUrl);
    }

    createCustomEngine(input: CreateCustomEngineInput) {
        return this.store().createCustomEngine(input);
    }

    updateCustomEngine(engineId: string, input: UpdateCustomEngineInput) {
        return this.store().updateCustomEngine(engineId, input);
    }

    deleteCustomEngine(engineId: string) {
        return this.store().deleteCustomEngine(engineId);
    }

    updatePresetOverride(engineId: string, patch: Partial<SearchEngineTemplate>) {
        return this.store().updatePresetOverride(engineId, patch);
    }

    resetPresetOverride(engineId: string) {
        return this.store().resetPresetOverride(engineId);
    }
}
