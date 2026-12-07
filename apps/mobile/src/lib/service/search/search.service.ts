/**
 * 搜索配置域服务：core SearchConfigStore 的手机端窄口——方法名与核心包 store 完全同名
 * （两屏 12 处调用点零改动），工厂体内闭包薄委托；UI 从此拿不到核心 store 对象。
 * 搜索是唯一在 service-factory 里换构造调用的域（`runtime.searchConfig` 直通 → 本工厂）。
 */
import type {CustomEngineDef, SearchConfigPublic, SearchEngineTemplate, SearchConfigStore} from '@novel-master/core';
import type {AppError, Result} from '@novel-master/core/errors';

/** 新建自定义引擎入参：核心包 CreateCustomEngineInput 的字段镜像（主入口不占公开面、子路径不暴露，按原字段形状内联）。 */
export interface CreateCustomEngineInput {
    readonly def: CustomEngineDef;
    readonly apiKey?: string;
    readonly baseUrl?: string;
}

/** 更新自定义引擎入参：核心包 UpdateCustomEngineInput 的字段镜像（apiKey/baseUrl 缺省保留、空串清除、非空覆盖）。 */
export interface UpdateCustomEngineInput {
    readonly name?: string;
    readonly template?: SearchEngineTemplate;
    readonly apiKey?: string;
    readonly baseUrl?: string;
}

/** 保存路径域校验的失败载荷：核心包 SearchConfigSaveError 同形（TOOL_SEARCH 两 key 的并集）。 */
type SearchConfigSaveError = AppError<'TOOL_SEARCH_INVALID_ARGUMENT'> | AppError<'TOOL_SEARCH_TEMPLATE_INVALID'>;

/** 搜索配置的手机端窄口：核心包 store 同名方法并集（列表 / 详情两屏调用点镜像）。 */
export interface SearchService {
    readConfig(): Promise<Result<SearchConfigPublic, AppError>>;
    setEnabled(engineId: string, on: boolean): Promise<Result<void, AppError>>;
    saveEngineKey(engineId: string, apiKey: string): Promise<Result<void, AppError>>;
    clearEngineKey(engineId: string): Promise<Result<void, AppError>>;
    setEngineBaseUrl(engineId: string, baseUrl: string): Promise<Result<void, AppError>>;
    createCustomEngine(input: CreateCustomEngineInput): Promise<Result<void, SearchConfigSaveError | AppError>>;
    updateCustomEngine(engineId: string, input: UpdateCustomEngineInput): Promise<Result<void, SearchConfigSaveError | AppError>>;
    updatePresetOverride(engineId: string, patch: Partial<SearchEngineTemplate>): Promise<Result<void, SearchConfigSaveError | AppError>>;
    resetPresetOverride(engineId: string): Promise<Result<void, AppError>>;
    deleteCustomEngine(engineId: string): Promise<Result<void, AppError>>;
}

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
