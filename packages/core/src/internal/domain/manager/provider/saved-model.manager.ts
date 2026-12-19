/**
 * 已保存模型管理器：模型行增删改、开关与按服务商查询，外加每个模型的设置（上下文窗口、
 * 计数方式、采样参数）和模型选择器（选择器行装配、默认模型指针）。
 *
 * @module domain/manager/provider/saved-model.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Random } from "@/api/common/util/random.js";
import { SavedModel } from "@/api/model/provider/saved-model.js";
import { SavedModelSettings, type SavedModelSettingsPatch } from "@/api/model/provider/saved-model-settings.js";
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";
import { ModelIdCodec } from "@/internal/domain/component/provider/model-id.codec.js";
import { ProviderModelRowBuilder } from "@/internal/domain/component/provider/provider-model-row.builder.js";
import { SavedModelInputValidator } from "@/internal/domain/component/provider/saved-model-input.validator.js";
import { SavedModelSettingsValidator } from "@/internal/domain/component/provider/saved-model-settings.validator.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { ModelPickerCurrentDto, ModelPickerRows } from "@/internal/domain/model/provider/model-picker.js";
import { SavedModelChanges, type SavedModelQueryParams } from "@/internal/domain/repository/provider/port/saved-model.port.js";

export interface ModelSelectionParams {
    readonly currentId?: string;
    readonly selectedId?: string;
}

export class SavedModelManager extends BaseManager {
    protected readonly row = "savedModelManager";

    private get savedModelRepository() { return this.container.get("savedModelRepository"); }
    private get providerManager() { return this.container.get("providerManager"); }
    private get defaultSettings() { return this.container.get("defaultSavedModelSettings"); }
    private get savedModelUuid() { return this.container.get("savedModelUuid"); }
    private get persistentState() { return this.container.get("persistentStateRepository"); }

    queryByParams(params: SavedModelQueryParams): Promise<Result<SavedModel[], AppError>> {
        return this.savedModelRepository.queryByParams(params);
    }

    queryById(savedModelId: string): Promise<Result<SavedModel | null, AppError>> {
        return this.savedModelRepository.queryById({ id: savedModelId });
    }

    async queryByProviderId(providerId: string, filter?: { enabled?: boolean }): Promise<Result<SavedModel[], AppError>> {
        const provider = await this.providerManager.queryById(providerId);
        if (!provider.ok) {
            return Result.err(provider.error);
        }
        return this.queryByParams({ providerId, enabled: filter?.enabled });
    }

    /** UUID 格式校验 + 行必须存在；失败统一包装成 PROVIDER_INVALID_SAVED_MODEL_ID。 */
    async queryValidatedById(savedModelId: string): Promise<Result<SavedModel, AppError>> {
        const format = SavedModelInputValidator.idFormat(savedModelId);
        if (!format.ok) {
            return Result.err(format.error);
        }
        const saved = await this.savedModelRepository.queryById({ id: format.value });
        if (saved.ok) {
            const required = SavedModelInputValidator.required(savedModelId, saved.value);
            if (!required.ok) {
                return Result.err(required.error);
            }
            return Result.ok(required.value);
        }
        return Result.err(new AppError("PROVIDER_INVALID_SAVED_MODEL_ID", { detail: saved.error.message, modelId: savedModelId }));
    }

    async insert(providerId: string, vendorModelId: string, modelName?: string): Promise<Result<SavedModel, AppError>> {
        return this.transactional(async (self) => {
            const provider = await self.providerManager.queryById(providerId);
            if (!provider.ok) {
                return Result.err(provider.error);
            }
            const normalizedVendorModelId = ModelIdCodec.normalize(providerId, vendorModelId);
            const trimmedModelName = modelName?.trim();
            if (trimmedModelName == null || trimmedModelName.length !== 0) {
                const persistedModelName = trimmedModelName ?? normalizedVendorModelId;
                const now = Date.now();
                const model = new SavedModel({
                    id: Random.uuid(),
                    providerId,
                    vendorModelId: normalizedVendorModelId,
                    modelName: persistedModelName,
                    settings: self.defaultSettings.of(normalizedVendorModelId),
                    enabled: true,
                    createdAtMs: now,
                    updatedAtMs: now,
                });
                const inserted = await self.savedModelRepository.insert(model);
                if (!inserted.ok) {
                    return Result.err(inserted.error);
                }
                return Result.ok(model);
            }
            return Result.err(new AppError("PROVIDER_INVALID_MODEL_NAME", { detail: "modelName must not be empty" }));
        });
    }

    async updateNameById(savedModelId: string, modelName?: string): Promise<Result<SavedModel, AppError>> {
        return this.transactional(async (self) => {
            const found = await self.queryValidatedById(savedModelId);
            if (!found.ok) {
                return Result.err(found.error);
            }
            const existing = found.value;
            const name = SavedModelInputValidator.updatedModelName(savedModelId, modelName, existing.modelName);
            if (!name.ok) {
                return Result.err(name.error);
            }
            const updatedAtMs = Date.now();
            const updated = new SavedModel({ ...existing, modelName: name.value, updatedAtMs });
            const stored = await self.savedModelRepository.updateByParams(new SavedModelChanges({ id: savedModelId, modelName: name.value, updatedAtMs }));
            if (!stored.ok) {
                return Result.err(stored.error);
            }
            return Result.ok(updated);
        });
    }

    async deleteById(savedModelId: string): Promise<Result<void, AppError>> {
        return this.transactional(async (self) => {
            const found = await self.queryValidatedById(savedModelId);
            if (!found.ok) {
                return Result.err(found.error);
            }
            const deleted = await self.savedModelRepository.deleteByParams({ id: savedModelId });
            if (!deleted.ok) {
                return Result.err(deleted.error);
            }
            if (deleted.value === 0) {
                return Result.err(new AppError("PROVIDER_NOT_FOUND", { detail: `Saved model not found: ${savedModelId}`, modelId: savedModelId }));
            }
            return Result.ok(undefined);
        });
    }

    enable(savedModelId: string): Promise<Result<SavedModel, AppError>> {
        return this.updateEnabledById(savedModelId, true);
    }

    disable(savedModelId: string): Promise<Result<SavedModel, AppError>> {
        return this.updateEnabledById(savedModelId, false);
    }

    async deleteByProviderId(providerId: string): Promise<Result<void, AppError>> {
        return this.transactional(async (self) => {
            const removed = await self.savedModelRepository.deleteByParams({ providerId });
            if (!removed.ok) {
                return Result.err(removed.error);
            }
            return Result.ok(undefined);
        });
    }

    async updateSettingsById(savedModelId: string, patch: SavedModelSettingsPatch): Promise<Result<SavedModel, AppError>> {
        return this.transactional(async (self) => {
            const found = await self.queryValidatedById(savedModelId);
            if (!found.ok) {
                return Result.err(found.error);
            }
            const existing = found.value;
            const windowCheck = SavedModelSettingsValidator.contextWindow(savedModelId, existing.providerId, patch.contextWindowTokens);
            if (!windowCheck.ok) {
                return Result.err(windowCheck.error);
            }
            const counterCheck = SavedModelSettingsValidator.tokenCounterMode(savedModelId, existing.providerId, patch.tokenCounterMode);
            if (!counterCheck.ok) {
                return Result.err(counterCheck.error);
            }
            const merged = SavedModelSettingsValidator.merge(existing.settings, patch);
            if (!merged.ok) {
                return Result.err(merged.error);
            }
            const updatedAtMs = Date.now();
            const updated = new SavedModel({ ...existing, settings: merged.value, updatedAtMs });
            const stored = await self.savedModelRepository.updateByParams(new SavedModelChanges({ id: savedModelId, settings: merged.value, updatedAtMs }));
            if (!stored.ok) {
                return Result.err(stored.error);
            }
            return Result.ok(updated);
        });
    }

    async resetContextWindowById(savedModelId: string): Promise<Result<SavedModel, AppError>> {
        return this.transactional(async (self) => {
            const found = await self.queryValidatedById(savedModelId);
            if (!found.ok) {
                return Result.err(found.error);
            }
            const defaults = self.defaultSettings.of(found.value.vendorModelId);
            return self.updateSettingsById(savedModelId, { contextWindowTokens: defaults.internal.contextWindowTokens });
        });
    }

    async queryContextWindowById(savedModelId: string): Promise<Result<number | null, AppError>> {
        const saved = await this.savedModelRepository.queryById({ id: savedModelId });
        if (!saved.ok) {
            return Result.err(saved.error);
        }
        return Result.ok(saved.value != null ? SavedModelSettings.contextWindowTokens(saved.value.settings) : null);
    }

    async queryTokenCounterModeById(savedModelId: string): Promise<Result<TokenizerOverride, AppError>> {
        const saved = await this.savedModelRepository.queryById({ id: savedModelId });
        if (!saved.ok) {
            return Result.err(saved.error);
        }
        return Result.ok(saved.value != null ? SavedModelSettings.tokenCounterMode(saved.value.settings) : "auto");
    }

    async modelPickerRows(params: ModelSelectionParams): Promise<Result<ModelPickerRows, AppError>> {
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

    private async updateEnabledById(savedModelId: string, enabled: boolean): Promise<Result<SavedModel, AppError>> {
        return this.transactional(async (self) => {
            const found = await self.queryValidatedById(savedModelId);
            if (!found.ok) {
                return Result.err(found.error);
            }
            const updatedAtMs = Date.now();
            const updated = new SavedModel({ ...found.value, enabled, updatedAtMs });
            const stored = await self.savedModelRepository.updateByParams(new SavedModelChanges({ id: savedModelId, enabled, updatedAtMs }));
            if (!stored.ok) {
                return Result.err(stored.error);
            }
            return Result.ok(updated);
        });
    }
}
