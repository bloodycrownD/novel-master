/**
 * 模型选择器行组装：给启用的已保存模型拼展示行（同名查重 subtitle、zh-CN 排序），
 * 以及当前模型和关闭态选中行的展示形状。
 *
 * @module domain/component/provider/provider-model-row.builder
 */

import { createTranslator, type MessageLike } from "@/api/common/i18n/index.js";
import { CORE_CATALOGS } from "@/api/common/i18n/generated-catalog.js";
import { SavedModelDisplayName } from "@/api/model/provider/format-saved-model-display-name.js";
import type { LlmProvider } from "@/api/model/provider/provider.js";
import type { SavedModel } from "@/api/model/provider/saved-model.js";
import type { ModelPickerCurrentDto, ModelPickerRow } from "@/internal/domain/model/provider/model-picker.js";

const coreT = createTranslator(CORE_CATALOGS, "zh-CN") as (message: MessageLike) => string;

export const ProviderModelRowBuilder = {
    /** 服务商展示名；列表里没有它时用「未知服务商」文案。 */
    displayNameOf(providers: readonly Pick<LlmProvider, "id" | "displayName">[], providerId: string): string {
        return providers.find((provider) => provider.id === providerId)?.displayName ?? coreT({ key: "ui.provider.unknown_provider" });
    },

    /** 过滤启用模型并拼行：同服务商同模型名出现多次时 subtitle 填 vendorModelId，整体按 label 的 zh-CN 序排。 */
    buildRows(providers: readonly Pick<LlmProvider, "id" | "displayName">[], models: readonly SavedModel[]): ModelPickerRow[] {
        const nameById = new Map(providers.map((provider) => [provider.id, provider.displayName]));
        const enabled = models.filter((model) => model.enabled);
        const nameCounts = new Map<string, number>();
        for (const model of enabled) {
            const key = `${model.providerId}\0${model.modelName}`;
            nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
        }
        const rows: ModelPickerRow[] = enabled.map((model) => {
            const duplicate = (nameCounts.get(`${model.providerId}\0${model.modelName}`) ?? 0) > 1;
            const providerDisplayName = nameById.get(model.providerId) ?? coreT({ key: "ui.provider.unknown_provider" });
            return { savedModelId: model.id, label: SavedModelDisplayName.format(providerDisplayName, model.modelName), subtitle: duplicate ? model.vendorModelId : undefined };
        });
        rows.sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));
        return rows;
    },

    /** 当前默认模型的展示行。 */
    formatCurrent(providerDisplayName: string, model: SavedModel): ModelPickerCurrentDto {
        return { savedModelId: model.id, label: SavedModelDisplayName.format(providerDisplayName, model.modelName), enabled: model.enabled };
    },

    /** 关闭态选中模型插回用的展示行。 */
    formatDisabledRow(providerDisplayName: string, model: SavedModel): ModelPickerRow {
        return { savedModelId: model.id, label: SavedModelDisplayName.format(providerDisplayName, model.modelName), subtitle: coreT({ key: "ui.provider.disabled_tag" }) };
    },
} as const;
