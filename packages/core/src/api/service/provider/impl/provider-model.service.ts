/**
 * Provider model 服务：逐方法转调模型建议、拉取、已保存模型、设置与选择管理器。
 *
 * @module service/provider/impl/provider-model.service
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { AbortScope } from "@/api/common/cancel/abort-scope.js";
import type { ModelSuggestion } from "@/internal/domain/model/provider/model-suggestion.js";
import type { SavedModel } from "@/api/model/provider/saved-model.js";
import type { SavedModelSettingsPatch } from "@/api/model/provider/saved-model-settings.js";
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { ModelPickerRows } from "@/internal/domain/model/provider/model-picker.js";
import type { ProviderModelFetchCancel, ProviderModelService } from "../port/provider-model.port.js";

export class DefaultProviderModelService implements ProviderModelService {
    private get modelSuggestionManager() { return CoreContainer.get("modelSuggestionManager"); }
    private get providerModelFetchManager() { return CoreContainer.get("providerModelFetchManager"); }
    private get savedModelManager() { return CoreContainer.get("savedModelManager"); }
    private get savedModelSettingsManager() { return CoreContainer.get("savedModelSettingsManager"); }
    private get modelSelectionManager() { return CoreContainer.get("modelSelectionManager"); }

    suggestList(providerId: string): Promise<Result<ModelSuggestion[], AppError>> {
        return this.modelSuggestionManager.queryByProviderId(providerId);
    }

    fetch(providerId: string, scope?: AbortScope, cancel?: ProviderModelFetchCancel): Promise<Result<void, AppError>> {
        return this.providerModelFetchManager.fetchByProviderId(providerId, scope, cancel);
    }

    save(providerId: string, vendorModelId: string, modelName?: string): Promise<Result<SavedModel, AppError>> {
        return this.savedModelManager.insert(providerId, vendorModelId, modelName);
    }

    savedList(providerId: string): Promise<Result<SavedModel[], AppError>> {
        return this.savedModelManager.queryByProviderId(providerId);
    }

    selectableList(providerId: string): Promise<Result<SavedModel[], AppError>> {
        return this.savedModelManager.queryByProviderId(providerId, { enabled: true });
    }

    editSaved(savedModelId: string, modelName?: string): Promise<Result<SavedModel, AppError>> {
        return this.savedModelManager.updateNameById(savedModelId, modelName);
    }

    deleteSaved(savedModelId: string): Promise<Result<void, AppError>> {
        return this.savedModelManager.deleteById(savedModelId);
    }

    setEnabled(savedModelId: string, enabled: boolean): Promise<Result<SavedModel, AppError>> {
        return enabled ? this.savedModelManager.enable(savedModelId) : this.savedModelManager.disable(savedModelId);
    }

    updateSettings(savedModelId: string, patch: SavedModelSettingsPatch): Promise<Result<SavedModel, AppError>> {
        return this.savedModelSettingsManager.updateById(savedModelId, patch);
    }

    resetContextWindowToDefault(savedModelId: string): Promise<Result<SavedModel, AppError>> {
        return this.savedModelSettingsManager.resetContextWindowById(savedModelId);
    }

    getSavedById(savedModelId: string): Promise<Result<SavedModel | null, AppError>> {
        return this.savedModelManager.queryById(savedModelId);
    }

    getContextWindow(savedModelId: string): Promise<Result<number | null, AppError>> {
        return this.savedModelSettingsManager.queryContextWindowById(savedModelId);
    }

    getTokenCounterMode(savedModelId: string): Promise<Result<TokenizerOverride, AppError>> {
        return this.savedModelSettingsManager.queryTokenCounterModeById(savedModelId);
    }

    modelPickerRows(params: { currentId?: string; selectedId?: string }): Promise<Result<ModelPickerRows, AppError>> {
        return this.modelSelectionManager.queryByParams(params);
    }

    setDefaultModel(params: { savedModelId: string }): Promise<Result<void, AppError>> {
        return this.modelSelectionManager.updateDefaultById(params.savedModelId);
    }

    cancelPull(providerId: string): void {
        this.providerModelFetchManager.cancelByProviderId(providerId);
    }
}
