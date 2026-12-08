/**
 * 搜索配置域服务实现：core SearchConfigStore 的手机端窄口——方法名与核心包 store 完全
 * 同名（两屏 12 处调用点零改动），工厂体内闭包薄委托；UI 从此拿不到核心 store 对象。
 * 搜索是唯一在 service-factory 里换构造调用的域（`runtime.searchConfig` 直通 → 本工厂）。
 * 方法面见 `../port/search.port.ts`。
 */
import type {SearchConfigStore} from '@novel-master/core/model/search';
import type {SearchService} from '../port/search.port';

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；ServiceFactory 是唯一调用方，内联会把域装配搬进工厂
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export function createSearchService(deps: {readonly store: SearchConfigStore}): SearchService {
    return {
        readConfig: () => deps.store.readConfig(),
        setEnabled: (engineId, on) => deps.store.setEnabled(engineId, on),
        saveEngineKey: (engineId, apiKey) => deps.store.saveEngineKey(engineId, apiKey),
        clearEngineKey: engineId => deps.store.clearEngineKey(engineId),
        setEngineBaseUrl: (engineId, baseUrl) => deps.store.setEngineBaseUrl(engineId, baseUrl),
        createCustomEngine: input => deps.store.createCustomEngine(input),
        updateCustomEngine: (engineId, input) => deps.store.updateCustomEngine(engineId, input),
        updatePresetOverride: (engineId, patch) => deps.store.updatePresetOverride(engineId, patch),
        resetPresetOverride: engineId => deps.store.resetPresetOverride(engineId),
        deleteCustomEngine: engineId => deps.store.deleteCustomEngine(engineId),
    };
}
