/**
 * 服务商与模型服务实现：core 五个服务对象的手机端窄口——成员名保留（界面调用点零改动），
 * 工厂体内闭包薄委托；UI 从此拿不到核心服务对象，也调不到窄口之外的核心方法。
 * 方法面与随迁类型见 `../port/providers.port.ts`。
 */
import {ModelDisplayLabel} from '@/lib/logic/providers/model-display-label';
import type {ProvidersService, ProvidersServiceDeps} from '../port/providers.port';

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；ServiceFactory 是唯一调用方，内联会把域装配搬进工厂
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export function createProvidersService(deps: ProvidersServiceDeps): ProvidersService {
    return {
        providers: {
            list: () => deps.coreProviders.list(),
            get: id => deps.coreProviders.get(id),
            create: input => deps.coreProviders.create(input),
            edit: (id, patch) => deps.coreProviders.edit(id, patch),
            delete: id => deps.coreProviders.delete(id),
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
        // 撞名键转接（spec §3.2 chatSessionsApi 先例）：ModelDisplayLabel 参数保持 {providers, providerModels} 成员名（useChatTabScope / chat-agent-meta 同款调用面），实现侧由 coreProviders 映射
        modelLabelText: async (savedModelId: string) => (await ModelDisplayLabel.resolve({providers: deps.coreProviders, providerModels: deps.providerModels}, savedModelId)).label,
    };
}
