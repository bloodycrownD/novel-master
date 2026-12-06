/**
 * Saved model label helpers for workspace currentModelId (UUID).
 */
import {SavedModelDisplayName} from '@novel-master/core/provider';
import type {ProvidersServiceDeps} from './providers.service';
import {coreT} from '@/i18n/core';

/** 模型 label 解析结果（展示层三态，裁定 B）：解析不报错、不回退裸 UUID。 */
export interface ModelDisplayLabelResult {
    readonly label: string;
    /** 模型自身的启用开关（设备本地属性）。 */
    readonly enabled: boolean;
    /** 模型是否还存在（false 时 label 是占位文案）。 */
    readonly exists: boolean;
}

export namespace ModelDisplayLabel {
    /**
   * 解析模型展示信息：存在 → 服务商前缀真名 + 开关态；不存在 / 读取失败 →
   * 占位文案（「模型不存在」）且 exists=false。悬空引用是展示态不是错误，
   * 永远返回结构化结果——报错只发生在执行落点（core 的运行时检查）。
   */
    export async function resolve(deps: Pick<ProvidersServiceDeps, 'providers' | 'providerModels'>, savedModelId: string): Promise<ModelDisplayLabelResult> {
        const saved = await deps.providerModels.getSavedById(savedModelId);
        if (saved.ok && saved.value != null) {
            const provider = await deps.providers.get(saved.value.providerId);
            if (provider.ok) {
                return {label: SavedModelDisplayName.format(provider.value.displayName, saved.value.modelName), enabled: saved.value.enabled, exists: true};
            }
        }
        return {label: coreT({key: "ui.provider.model_missing"}), enabled: false, exists: false};
    }

    /**
   * 结构化结果 → 行展示文本：关闭态追加「（已关闭）」后缀，缺失态占位即
   * label 本身。三个消费方（ProfileTab / AgentList / chat-agent-meta）共用，
   * 后缀口径只写这一份。
   */
    export function text(resolved: ModelDisplayLabelResult): string {
        return resolved.exists && !resolved.enabled ? `${resolved.label}（${coreT({key: "ui.provider.disabled_tag"})}）` : resolved.label;
    }
}
