/**
 * Saved model label helpers for workspace currentModelId (UUID).
 */
import {SavedModelDisplayName} from '@novel-master/core/model/provider';
import type {ProviderModelService, ProviderService} from '@novel-master/core/service/provider';
import type {ModelDisplayLabelResult} from '@/lib/model/providers/model-display-label';
import {coreT} from '@/lib/utils/i18n/core';

export const ModelDisplayLabel = {
    /**
     * 解析模型展示信息：存在且启用 → 服务商前缀真名；已关闭、已删除、读取失败一律
     * → 占位文案「模型不存在」且 exists=false。展示层不区分「关闭」与「删除」（对调用方
     * 来说都是从模型表里取不到），解析不报错、不回退裸 UUID——报错只发生在执行落点
     * （core 的运行时检查）。参数成员名保持 {providers, providerModels}（providers 服务的
     * modelLabelText 与 chat-agent-meta / useChatTabScope 同款调用面），类型只收本方法
     * 读的两个方法，不再派生自 ProvidersServiceDeps（其成员已对齐登记表条目名 coreProviders）。
     */
    async resolve(deps: {providers: Pick<ProviderService, 'get'>; providerModels: Pick<ProviderModelService, 'getSavedById'>}, savedModelId: string): Promise<ModelDisplayLabelResult> {
        const saved = await deps.providerModels.getSavedById(savedModelId);
        if (saved.ok && saved.value?.enabled) {
            const provider = await deps.providers.get(saved.value.providerId);
            if (provider.ok) {
                return {label: SavedModelDisplayName.format(provider.value.displayName, saved.value.modelName), exists: true};
            }
        }
        return {label: coreT({key: "ui.provider.model_missing"}), exists: false};
    },
} as const;
