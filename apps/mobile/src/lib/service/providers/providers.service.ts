/**
 * 服务商与模型服务：core 五个服务对象的手机端窄口——成员名保留（界面调用点零改动）、
 * 成员类型换成手机端 interface（界面实际调用过的核心方法并集，逐签名镜像），工厂体内
 * 闭包薄委托；UI 从此拿不到核心服务对象，也调不到窄口之外的核心方法。
 * `modelLabelText` 是绑定依赖的模型行展示文本（已关闭 / 已删除统一显示「模型不存在」）。
 */
import type {AbortScope} from '@novel-master/core/abort';
import type {SessionAgentConfig, SessionAgentConfigPatch, SessionService} from '@novel-master/core/chat';
import type {PersistentState} from '@novel-master/core';
import type {ProviderModelService, ProviderService, ProviderServiceBundle} from '@novel-master/core/provider';
import type {CreateProviderInput, EditProviderPatch, LlmProvider, ProviderListItem, SavedModel, SavedModelSettingsPatch} from '@novel-master/core/provider';
import type {AppError, Result} from '@novel-master/core/errors';
import {ModelDisplayLabel} from './model-display-label';

/** 远程拉取的模型建议（未落库）：核心包 ModelSuggestion 的字段镜像（桶文件未导出该类型，按原字段形状内联）。 */
export interface ModelSuggestion {
    readonly providerId: string;
    readonly vendorModelId: string;
    readonly displayName: string | null;
    readonly stale: boolean;
    readonly lastSeenAtMs: number;
}

/** 服务商服务的手机端窄口：列表 / 读 / 建 / 改 / 删（列表、详情、新建、键值列表页调用点镜像）。 */
export interface ProviderServiceHandle {
    list(): Promise<Result<ProviderListItem[], AppError>>;
    get(id: string): Promise<Result<LlmProvider, AppError>>;
    create(input: CreateProviderInput): Promise<Result<LlmProvider, AppError>>;
    edit(id: string, patch: EditProviderPatch): Promise<Result<LlmProvider, AppError>>;
    delete(id: string): Promise<Result<void, AppError>>;
}

/** 已保存模型服务的手机端窄口：拉取 / 建议 / 保存 / 改名 / 删除 / 启停 / 设置与预算（模型管理、拉取页、采样页调用点镜像）。 */
export interface ProviderModelServiceHandle {
    fetch(providerId: string, scope?: AbortScope): Promise<Result<void, AppError>>;
    suggestList(providerId: string): Promise<Result<ModelSuggestion[], AppError>>;
    savedList(providerId: string): Promise<Result<SavedModel[], AppError>>;
    selectableList(providerId: string): Promise<Result<SavedModel[], AppError>>;
    save(providerId: string, vendorModelId: string, modelName?: string): Promise<Result<SavedModel, AppError>>;
    editSaved(savedModelId: string, modelName?: string): Promise<Result<SavedModel, AppError>>;
    deleteSaved(savedModelId: string): Promise<Result<void, AppError>>;
    setEnabled(savedModelId: string, enabled: boolean): Promise<Result<SavedModel, AppError>>;
    updateSettings(savedModelId: string, patch: SavedModelSettingsPatch): Promise<Result<SavedModel, AppError>>;
    resetContextWindowToDefault(savedModelId: string): Promise<Result<SavedModel, AppError>>;
    getSavedById(savedModelId: string): Promise<Result<SavedModel | null, AppError>>;
}

/** workspace 指针的手机端窄口：当前服务商 / 模型的读、写、复位（删除级联与模型选择弹层调用点镜像）。 */
export interface PersistentStateHandle {
    getCurrentProviderId(): Promise<Result<string | undefined, AppError>>;
    getCurrentModelId(): Promise<Result<string | undefined, AppError>>;
    setCurrentModelId(id: string): Promise<Result<void, AppError>>;
    resetCurrentProviderId(): Promise<void>;
    resetCurrentModelId(): Promise<void>;
}

/** 已保存模型仓储的手机端窄口：按服务商列全量行（用量统计页调用点镜像）。 */
export interface SavedModelRepoHandle {
    listByProvider(providerId: string): Promise<Result<SavedModel[], AppError>>;
}

/** 会话智能体配置的手机端窄口：读 / partial overlay 更新（模型选择弹层两 scope 调用点镜像）。 */
export interface SessionAgentConfigHandle {
    getSessionAgentConfig(id: string): Promise<Result<SessionAgentConfig, AppError>>;
    updateSessionAgentConfig(id: string, patch: SessionAgentConfigPatch): Promise<Result<SessionAgentConfig, AppError>>;
}

export interface ProvidersService {
    readonly providers: ProviderServiceHandle;
    readonly providerModels: ProviderModelServiceHandle;
    readonly state: PersistentStateHandle;
    readonly savedModelRepo: SavedModelRepoHandle;
    readonly sessions: SessionAgentConfigHandle;
    /** 行展示文本（已关闭 / 已删除统一占位「模型不存在」，不回退裸 UUID）；页面组件经注册表取用。 */
    readonly modelLabelText: (savedModelId: string) => Promise<string>;
}

export interface ProvidersServiceDeps {
    readonly providers: ProviderService;
    readonly providerModels: ProviderModelService;
    readonly state: PersistentState;
    readonly savedModelRepo: ProviderServiceBundle['savedModelRepo'];
    readonly sessions: SessionService;
}

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；ServiceFactory 是唯一调用方，内联会把域装配搬进工厂
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export function createProvidersService(deps: ProvidersServiceDeps): ProvidersService {
    return {
        providers: {
            list: () => deps.providers.list(),
            get: id => deps.providers.get(id),
            create: input => deps.providers.create(input),
            edit: (id, patch) => deps.providers.edit(id, patch),
            delete: id => deps.providers.delete(id),
        },
        providerModels: {
            fetch: (providerId, scope) => deps.providerModels.fetch(providerId, scope),
            suggestList: providerId => deps.providerModels.suggestList(providerId),
            savedList: providerId => deps.providerModels.savedList(providerId),
            selectableList: providerId => deps.providerModels.selectableList(providerId),
            save: (providerId, vendorModelId, modelName) => deps.providerModels.save(providerId, vendorModelId, modelName),
            editSaved: (savedModelId, modelName) => deps.providerModels.editSaved(savedModelId, modelName),
            deleteSaved: savedModelId => deps.providerModels.deleteSaved(savedModelId),
            setEnabled: (savedModelId, enabled) => deps.providerModels.setEnabled(savedModelId, enabled),
            updateSettings: (savedModelId, patch) => deps.providerModels.updateSettings(savedModelId, patch),
            resetContextWindowToDefault: savedModelId => deps.providerModels.resetContextWindowToDefault(savedModelId),
            getSavedById: savedModelId => deps.providerModels.getSavedById(savedModelId),
        },
        state: {
            getCurrentProviderId: () => deps.state.getCurrentProviderId(),
            getCurrentModelId: () => deps.state.getCurrentModelId(),
            setCurrentModelId: id => deps.state.setCurrentModelId(id),
            resetCurrentProviderId: () => deps.state.resetCurrentProviderId(),
            resetCurrentModelId: () => deps.state.resetCurrentModelId(),
        },
        savedModelRepo: {
            listByProvider: providerId => deps.savedModelRepo.listByProvider(providerId),
        },
        sessions: {
            getSessionAgentConfig: id => deps.sessions.getSessionAgentConfig(id),
            updateSessionAgentConfig: (id, patch) => deps.sessions.updateSessionAgentConfig(id, patch),
        },
        modelLabelText: async (savedModelId: string) => (await ModelDisplayLabel.resolve(deps, savedModelId)).label,
    };
}
