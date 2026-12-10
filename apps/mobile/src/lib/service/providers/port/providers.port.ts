/**
 * 服务商与模型服务端口：core 五个服务对象的手机端窄口——成员名保留（界面调用点零改动）、
 * 成员类型换成手机端 interface（界面实际调用过的核心方法并集，逐签名镜像）；UI 从此拿不到
 * 核心服务对象，也调不到窄口之外的核心方法。`modelLabelText` 是绑定依赖的模型行展示文本
 * （已关闭 / 已删除统一显示「模型不存在」）。实现住 `impl/providers.service.ts`。
 */
import type {AbortScope} from '@novel-master/core/model/abort';
import type {SessionAgentConfig, SessionAgentConfigPatch} from '@novel-master/core/model/chat';
import type {SessionService} from '@novel-master/core/service/chat';
import type {PersistentState} from '@novel-master/core/service/persistent-state';
import type {ModelPickerRows, ProviderModelService, ProviderService} from '@novel-master/core/service/provider';
import type {CreateProviderInput, EditProviderPatch, ProviderListItem} from '@novel-master/core/service/provider';
import type {LlmProvider, SavedModel, SavedModelSettingsPatch} from '@novel-master/core/model/provider';
import type {AppError, Result} from '@novel-master/core/common';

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

/** 已保存模型服务的手机端窄口：拉取 / 建议 / 保存 / 改名 / 删除 / 启停 / 设置与预算、选择器行拼装与设默认（模型管理、拉取页、采样页、模型选择弹层、智能体编辑调用点镜像）。 */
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
    /** 模型选择器行拼装（R19：可选列表 + 同名查重 + label + 排序 + 关闭态选中插回，单点在核心；mobile 读 selectedId）。 */
    modelPickerRows(params: {currentId?: string; selectedId?: string}): Promise<Result<ModelPickerRows, AppError>>;
    /** 设 workspace 默认模型（裁决⑦：enabled 校验在核心单点，两端生效，PROVIDER_MODEL_UNAVAILABLE 不变）。 */
    setDefaultModel(params: {savedModelId: string}): Promise<Result<void, AppError>>;
}

/** workspace 指针的手机端窄口：当前服务商 / 模型的读、写、复位（删除级联与模型选择弹层调用点镜像）。 */
export interface PersistentStateHandle {
    getCurrentProviderId(): Promise<Result<string | undefined, AppError>>;
    getCurrentModelId(): Promise<Result<string | undefined, AppError>>;
    setCurrentModelId(id: string): Promise<Result<void, AppError>>;
    resetCurrentProviderId(): Promise<void>;
    resetCurrentModelId(): Promise<void>;
}

/** 已保存模型仓储的手机端窄口：按服务商列全量行（用量统计页调用点镜像）；仓储已收回核心，实现体经 `providerModels.savedList`（spec §253）。 */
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

/** 登记行 providers 的依赖：成员名 = 登记表条目名（spec §2.2，撞名的 core 条目加 core 前缀），方法体经 deps.X 懒解析现取；savedModelRepo 仓储已收回核心，不再出厂（spec §253）。 */
export interface ProvidersServiceDeps {
    readonly coreProviders: ProviderService;
    readonly providerModels: ProviderModelService;
    readonly state: PersistentState;
    readonly sessions: SessionService;
}
