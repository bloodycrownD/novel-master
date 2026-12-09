/**
 * 搜索配置域服务端口：core SearchConfigStore 的手机端窄口方法面——方法名与核心包 store
 * 完全同名（两屏 12 处调用点零改动）。实现住 `impl/search.service.ts`（搜索是唯一在
 * service-factory 里换构造调用的域：`runtime.searchConfig` 直通 → 本工厂）。
 */
import type {CustomEngineDef, SearchConfigPublic, SearchConfigStore, SearchEngineTemplate} from '@novel-master/core/model/search';
import type {AppError, Result} from '@novel-master/core/common';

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

/** 登记行 search 的依赖：成员名 = 登记表条目名（spec §2.2），方法体经 deps.searchConfig 懒解析现取。 */
export interface SearchServiceDeps {
    readonly searchConfig: SearchConfigStore;
}
