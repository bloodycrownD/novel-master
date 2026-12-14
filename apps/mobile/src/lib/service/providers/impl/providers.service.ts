/**
 * 服务商与模型服务实现：core 五个服务对象的手机端窄口——成员名保留（界面调用点零改动），
 * 类字段闭包薄委托；UI 从此拿不到核心服务对象，也调不到窄口之外的核心方法。
 * 方法面与随迁类型见 `../port/providers.port.ts`。
 */
import {ModelDisplayLabel} from '@/lib/logic/providers/model-display-label';
import {Container} from '@/lib/container';
import type {ProvidersService as ProvidersServicePort} from '../port/providers.port';

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+类形态）；内联会把窄口装配搬进宿主 hook。
export class ProvidersService implements ProvidersServicePort {
    // 依赖构造参数改取值属性：撞公开窄口成员名的三个按 core 前缀消歧（skills.service 同款），get() 参数仍为登记表条目名。
    private get coreProviders() { return Container.get('coreProviders'); }
    private get coreProviderModels() { return Container.get('providerModels'); }
    private get coreState() { return Container.get('state'); }
    private get coreSessions() { return Container.get('sessions'); }

    readonly providers: ProvidersServicePort['providers'] = {
        list: () => this.coreProviders.list(),
        get: id => this.coreProviders.get(id),
        create: input => this.coreProviders.create(input),
        edit: (id, patch) => this.coreProviders.edit(id, patch),
        delete: id => this.coreProviders.delete(id),
    };

    readonly providerModels: ProvidersServicePort['providerModels'] = {
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        fetch: (providerId, scope) => this.coreProviderModels.fetch(providerId, scope),
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        suggestList: providerId => this.coreProviderModels.suggestList(providerId),
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        savedList: providerId => this.coreProviderModels.savedList(providerId),
        selectableList: providerId => this.coreProviderModels.selectableList(providerId),
        save: (providerId, vendorModelId, modelName) => this.coreProviderModels.save(providerId, vendorModelId, modelName),
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        editSaved: (savedModelId, modelName) => this.coreProviderModels.editSaved(savedModelId, modelName),
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        deleteSaved: savedModelId => this.coreProviderModels.deleteSaved(savedModelId),
        setEnabled: (savedModelId, enabled) => this.coreProviderModels.setEnabled(savedModelId, enabled),
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        updateSettings: (savedModelId, patch) => this.coreProviderModels.updateSettings(savedModelId, patch),
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        resetContextWindowToDefault: savedModelId => this.coreProviderModels.resetContextWindowToDefault(savedModelId),
        getSavedById: savedModelId => this.coreProviderModels.getSavedById(savedModelId),
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        modelPickerRows: params => this.coreProviderModels.modelPickerRows(params),
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        setDefaultModel: params => this.coreProviderModels.setDefaultModel(params),
    };

    readonly state: ProvidersServicePort['state'] = {
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        getCurrentProviderId: () => this.coreState.getCurrentProviderId(),
        getCurrentModelId: () => this.coreState.getCurrentModelId(),
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        setCurrentModelId: id => this.coreState.setCurrentModelId(id),
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        resetCurrentProviderId: () => this.coreState.resetCurrentProviderId(),
        // nm-style: keep-public — 窄口薄委托（spec §3.2：service 是页面唯一出口，UI 不可达窄口外核心面），成员名逐字保留是设计不是包装。
        resetCurrentModelId: () => this.coreState.resetCurrentModelId(),
    };

    readonly savedModelRepository: ProvidersServicePort['savedModelRepository'] = {
        // 仓储已收回核心（spec §253）：按服务商列全量行改走 providerModels.savedList（底账 3.13 比对同语义）。
        // nm-style: keep-public — 窄口薄委托 + 语义改名转接（listByProvider → savedList，底账 3.13 比对同语义），不是可删包装。
        listByProvider: providerId => this.coreProviderModels.savedList(providerId),
    };

    readonly sessions: ProvidersServicePort['sessions'] = {
        getSessionAgentConfig: id => this.coreSessions.getSessionAgentConfig(id),
        updateSessionAgentConfig: (id, patch) => this.coreSessions.updateSessionAgentConfig(id, patch),
    };

    // 撞名键转接（spec §3.2 chatSessionsApi 先例）：ModelDisplayLabel 参数保持 {providers, providerModels} 成员名（useChatTabScope / chat-agent-meta 同款调用面），实现侧由 coreProviders 映射
    async modelLabelText(savedModelId: string) {
        return (await ModelDisplayLabel.resolve({providers: this.coreProviders, providerModels: this.coreProviderModels}, savedModelId)).label;
    }
}
