/**
 * 模型选择管理器：模型选择器行装配与默认模型指针设置。
 *
 * @module domain/manager/provider/model-selection.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { SavedModel } from "@/api/model/provider/saved-model.js";
import { ProviderModelRowBuilder } from "@/internal/domain/component/provider/provider-model-row.builder.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { ModelPickerCurrentDto, ModelPickerRows } from "@/internal/domain/model/provider/model-picker.js";

export interface ModelSelectionParams {
    readonly currentId?: string;
    readonly selectedId?: string;
}

export class ModelSelectionManager extends BaseManager {
    protected readonly row = "modelSelectionManager";

    private get savedModelRepository() { return this.container.get("savedModelRepository"); }
    private get providerManager() { return this.container.get("providerManager"); }
    private get savedModelUuid() { return this.container.get("savedModelUuid"); }
    private get persistentState() { return this.container.get("persistentStateRepository"); }

    async queryByParams(params: ModelSelectionParams): Promise<Result<ModelPickerRows, AppError>> {
        const listed = await this.providerManager.queryAll();
        if (!listed.ok) {
            return Result.err(listed.error);
        }
        const providers = listed.value;
        const providerIds = providers.map((provider) => provider.id);
        let savedResult: Result<SavedModel[], AppError>;
        if (providerIds.length === 0) {
            savedResult = Result.ok([]);
        } else {
            savedResult = await this.savedModelRepository.queryByParams({ providerIds, enabled: true });
        }
        if (!savedResult.ok) {
            return Result.err(savedResult.error);
        }
        const rows = ProviderModelRowBuilder.buildRows(providers, savedResult.value);
        let currentModel: ModelPickerCurrentDto | undefined;
        if (params.currentId != null) {
            const saved = await this.savedModelRepository.queryById({ id: params.currentId });
            if (!saved.ok) {
                return Result.err(saved.error);
            }
            if (saved.value != null) {
                const provider = await this.providerManager.queryById(saved.value.providerId);
                if (!provider.ok) {
                    return Result.err(provider.error);
                }
                currentModel = ProviderModelRowBuilder.formatCurrent(provider.value.displayName, saved.value);
            }
        }
        if (params.selectedId != null && !rows.some((row) => row.savedModelId === params.selectedId)) {
            const saved = await this.savedModelRepository.queryById({ id: params.selectedId });
            if (saved.ok && saved.value != null) {
                const providerDisplayName = ProviderModelRowBuilder.displayNameOf(providers, saved.value.providerId);
                rows.push(ProviderModelRowBuilder.formatDisabledRow(providerDisplayName, saved.value));
            }
        }
        return Result.ok({ rows, currentId: params.currentId, currentModel, selectedId: params.selectedId });
    }

    async updateDefaultById(savedModelId: string): Promise<Result<void, AppError>> {
        const saved = await this.savedModelUuid.assert(savedModelId);
        if (!saved.ok) {
            return Result.err(saved.error);
        }
        if (!saved.value.enabled) {
            return Result.err(new AppError("PROVIDER_MODEL_UNAVAILABLE", { modelId: saved.value.id, model_label: saved.value.modelName }));
        }
        return this.persistentState.setCurrentModelId(saved.value.id);
    }
}
