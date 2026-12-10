/**
 * 服务商与模型服务实现：core 五个服务对象的手机端窄口——成员名保留（界面调用点零改动），
 * 类字段闭包薄委托；UI 从此拿不到核心服务对象，也调不到窄口之外的核心方法。
 * 方法面与随迁类型见 `../port/providers.port.ts`。
 */
import {ModelDisplayLabel} from '@/lib/logic/providers/model-display-label';
import type {ProvidersService as ProvidersServicePort, ProvidersServiceDeps} from '../port/providers.port';

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+类形态）；内联会把窄口装配搬进宿主 hook。
export class ProvidersService implements ProvidersServicePort {
    constructor(private readonly deps: ProvidersServiceDeps) {}

    readonly providers: ProvidersServicePort['providers'] = {
        list: () => this.deps.coreProviders.list(),
        get: id => this.deps.coreProviders.get(id),
        create: input => this.deps.coreProviders.create(input),
        edit: (id, patch) => this.deps.coreProviders.edit(id, patch),
        delete: id => this.deps.coreProviders.delete(id),
    };

    readonly providerModels: ProvidersServicePort['providerModels'] = {
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        fetch: (providerId, scope) => this.deps.providerModels.fetch(providerId, scope),
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        suggestList: providerId => this.deps.providerModels.suggestList(providerId),
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        savedList: providerId => this.deps.providerModels.savedList(providerId),
        selectableList: providerId => this.deps.providerModels.selectableList(providerId),
        save: (providerId, vendorModelId, modelName) => this.deps.providerModels.save(providerId, vendorModelId, modelName),
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        editSaved: (savedModelId, modelName) => this.deps.providerModels.editSaved(savedModelId, modelName),
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        deleteSaved: savedModelId => this.deps.providerModels.deleteSaved(savedModelId),
        setEnabled: (savedModelId, enabled) => this.deps.providerModels.setEnabled(savedModelId, enabled),
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        updateSettings: (savedModelId, patch) => this.deps.providerModels.updateSettings(savedModelId, patch),
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        resetContextWindowToDefault: savedModelId => this.deps.providerModels.resetContextWindowToDefault(savedModelId),
        getSavedById: savedModelId => this.deps.providerModels.getSavedById(savedModelId),
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        modelPickerRows: params => this.deps.providerModels.modelPickerRows(params),
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        setDefaultModel: params => this.deps.providerModels.setDefaultModel(params),
    };

    readonly state: ProvidersServicePort['state'] = {
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        getCurrentProviderId: () => this.deps.state.getCurrentProviderId(),
        getCurrentModelId: () => this.deps.state.getCurrentModelId(),
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        setCurrentModelId: id => this.deps.state.setCurrentModelId(id),
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        resetCurrentProviderId: () => this.deps.state.resetCurrentProviderId(),
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        resetCurrentModelId: () => this.deps.state.resetCurrentModelId(),
    };

    readonly savedModelRepo: ProvidersServicePort['savedModelRepo'] = {
        // 仓储已收回核心（spec §253）：按服务商列全量行改走 providerModels.savedList（底账 3.13 比对同语义）。
        // nm-style: keep-public — 窄口薄委托 + 语义改名转接（listByProvider → savedList，底账 3.13 比对同语义），不是可删包装。
        listByProvider: providerId => this.deps.providerModels.savedList(providerId),
    };

    readonly sessions: ProvidersServicePort['sessions'] = {
        getSessionAgentConfig: id => this.deps.sessions.getSessionAgentConfig(id),
        updateSessionAgentConfig: (id, patch) => this.deps.sessions.updateSessionAgentConfig(id, patch),
    };

    // 撞名键转接（spec §3.2 chatSessionsApi 先例）：ModelDisplayLabel 参数保持 {providers, providerModels} 成员名（useChatTabScope / chat-agent-meta 同款调用面），实现侧由 coreProviders 映射
    async modelLabelText(savedModelId: string) {
        return (await ModelDisplayLabel.resolve({providers: this.deps.coreProviders, providerModels: this.deps.providerModels}, savedModelId)).label;
    }
}
