/**
 * Saved model label helpers for workspace currentModelId (UUID).
 */
import {ModelDisplayName} from '@novel-master/core/model/provider';
import type {ModelService} from '@novel-master/core/service/model';
import type {ProviderService} from '@novel-master/core/service/provider';
import {Container} from '@/lib/container';
import type {ModelDisplayLabelResult} from '@/lib/model/providers/model-display-label';
import {coreT} from '@/lib/utils/i18n/core';

export const ModelDisplayLabel = {
    /** 一行模型的展示文本：存在且启用时是「服务商名 / 模型名」，已关闭、已删除、读取失败都显示「模型不存在」。 */
    async label(savedModelId: string): Promise<string> {
        const resolved = await ModelDisplayLabel.resolve({providers: Container.get('providerService'), models: Container.get('modelService')}, savedModelId);
        return resolved.label;
    },

    /**
     * 解析模型展示信息：存在且启用 → 服务商前缀真名；已关闭、已删除、读取失败一律
     * → 占位文案「模型不存在」且 exists=false。展示层不区分「关闭」与「删除」（对调用方
     * 来说都是从模型表里取不到），解析不报错、不回退裸 UUID——报错只发生在执行落点
     * （core 的运行时检查）。参数成员名保持 {providers, models}（providers 服务的
     * modelLabelText 与 chat-agent-meta / useChatTabScope 同款调用面），类型只收本方法
     * 读的两个方法，不再派生自 ProvidersServiceDeps（其成员已对齐登记表条目名 coreProviders）。
     */
    async resolve(deps: {providers: Pick<ProviderService, 'queryById'>; models: Pick<ModelService, 'queryById'>}, savedModelId: string): Promise<ModelDisplayLabelResult> {
        const saved = await deps.models.queryById(savedModelId);
        if (saved.ok && saved.value?.enabled) {
            const provider = await deps.providers.queryById(saved.value.providerId);
            if (provider.ok) {
                return {label: ModelDisplayName.format(provider.value.displayName, saved.value.modelName), exists: true};
            }
        }
        return {label: coreT({key: "ui.provider.model_missing"}), exists: false};
    },
} as const;
