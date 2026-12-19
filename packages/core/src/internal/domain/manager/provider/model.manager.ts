/**
 * 已保存模型管理器：模型行增删改、开关与按服务商查询，外加每个模型的设置（上下文窗口、
 * 计数方式、采样参数）和模型选择器（选择器行装配、默认模型指针）。
 *
 * @module domain/manager/provider/model.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Model } from "@/api/model/provider/model.js";
import { ModelSettings } from "@/api/model/provider/model-settings.js";
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";
import { ModelDefaultSettingsFactory } from "@/internal/domain/component/provider/model-default-settings.factory.js";
import type { CreateModelInput, UpdateModelInput } from "@/internal/domain/model/provider/provider-service-types.js";
import { ModelIdCodec } from "@/internal/domain/component/provider/model-id.codec.js";
import { ModelRowBuilder } from "@/internal/domain/component/provider/model-row.builder.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { ModelPickerCurrentDto, ModelPickerRows } from "@/internal/domain/model/provider/model-picker.js";
import { ModelSettingsJson } from "@/internal/domain/model/provider/model-settings-from-json.js";
import { TokenCounterModePref } from "@/internal/domain/model/tokenizer/read-token-counter-mode-pref.js";
import type { ModelQueryParams } from "@/internal/domain/repository/provider/port/model.port.js";

export interface ModelSelectionParams {
    readonly currentId?: string;
    readonly selectedId?: string;
}

export class ModelManager extends BaseManager {
    protected readonly row = "modelManager";

    private get modelRepository() { return this.container.get("modelRepository"); }
    private get providerManager() { return this.container.get("providerManager"); }
    private get persistentState() { return this.container.get("persistentStateRepository"); }

    /** 按条件查模型；条件里带了服务商编号时，先确认这个服务商存在。 */
    async queryByParams(params: ModelQueryParams): Promise<Result<Model[], AppError>> {
        if (params.providerId != null) {
            const provider = await this.providerManager.queryById(params.providerId);
            if (!provider.ok) {
                return Result.err(provider.error);
            }
        }
        return this.modelRepository.queryByParams(params);
    }

    queryById(savedModelId: string): Promise<Result<Model | null, AppError>> {
        return this.modelRepository.queryById({ id: savedModelId });
    }

    async insert(input: CreateModelInput): Promise<Result<Model, AppError>> {
        const { providerId, vendorModelId, modelName } = input;
        const trimmedModelName = modelName?.trim();
        if (trimmedModelName === "") {
            const failure: Result<Model, AppError> = Result.err(new AppError("PROVIDER_INVALID_MODEL_NAME", { detail: "modelName must not be empty" }));
            return failure;
        }
        return this.transactional(async (self) => {
            const provider = await self.providerManager.queryById(providerId);
            if (!provider.ok) {
                return Result.err(provider.error);
            }
            const normalizedVendorModelId = ModelIdCodec.normalize(providerId, vendorModelId);
            const model = new Model(providerId, normalizedVendorModelId, trimmedModelName ?? normalizedVendorModelId, ModelDefaultSettingsFactory.of(normalizedVendorModelId));
            const inserted = await self.modelRepository.insert(model);
            if (!inserted.ok) {
                return Result.err(inserted.error);
            }
            return Result.ok(model);
        });
    }

    /** 改一个模型：改名、开关、改设置、恢复默认上下文窗口都走这里；没给的字段不动。 */
    async updateByParams(input: UpdateModelInput): Promise<Result<Model, AppError>> {
        const { savedModelId, modelName, enabled, settings, resetContextWindow } = input;
        const trimmedModelName = modelName?.trim();
        if (trimmedModelName === "") {
            const failure: Result<Model, AppError> = Result.err(new AppError("PROVIDER_INVALID_MODEL_NAME", { detail: "modelName must not be empty", modelId: savedModelId }));
            return failure;
        }
        return this.transactional(async (self) => {
            const found = await self.queryById(savedModelId);
            if (!found.ok) {
                return Result.err(found.error);
            }
            if (found.value == null) {
                const failure: Result<Model, AppError> = Result.err(new AppError("PROVIDER_NOT_FOUND", { detail: `Saved model not found: ${savedModelId}`, modelId: savedModelId }));
                return failure;
            }
            const existing = found.value;
            const updatedAtMs = Date.now();
            if (settings == null && resetContextWindow !== true) {
                const stored = await self.writeUpdate(existing, { modelName: trimmedModelName, enabled, updatedAtMs });
                return stored;
            }
            const defaults = ModelDefaultSettingsFactory.of(existing.vendorModelId);
            const patch = resetContextWindow === true ? { ...settings, contextWindowTokens: defaults.internal.contextWindowTokens } : (settings ?? {});
            const windowTokens = patch.contextWindowTokens;
            if (windowTokens != null && (!Number.isInteger(windowTokens) || windowTokens <= 0)) {
                const failure: Result<Model, AppError> = Result.err(new AppError("PROVIDER_INVALID_ARGUMENT", { detail: "contextWindowTokens must be a positive integer", modelId: savedModelId, providerId: existing.providerId }));
                return failure;
            }
            const counterMode = patch.tokenCounterMode;
            if (counterMode != null && !TokenCounterModePref.isValid(counterMode)) {
                const failure: Result<Model, AppError> = Result.err(new AppError("PROVIDER_INVALID_ARGUMENT", { detail: `Invalid tokenCounterMode: ${counterMode}`, modelId: savedModelId, providerId: existing.providerId }));
                return failure;
            }
            const merged = ModelSettings.applyPatch(existing.settings, patch);
            const persistable = ModelSettingsJson.assertPersistable(merged);
            if (!persistable.ok) {
                const failure: Result<Model, AppError> = Result.err(new AppError("PROVIDER_INVALID_ARGUMENT", { detail: persistable.error.message }));
                return failure;
            }
            return self.writeUpdate(existing, { modelName: trimmedModelName, enabled, settings: merged, updatedAtMs });
        });
    }

    async deleteById(savedModelId: string): Promise<Result<void, AppError>> {
        return this.transactional(async (self) => {
            const deleted = await self.modelRepository.deleteByParams({ id: savedModelId });
            if (!deleted.ok) {
                return Result.err(deleted.error);
            }
            if (deleted.value === 0) {
                const failure: Result<void, AppError> = Result.err(new AppError("PROVIDER_NOT_FOUND", { detail: `Saved model not found: ${savedModelId}`, modelId: savedModelId }));
                return failure;
            }
            return Result.ok(undefined);
        });
    }

    async deleteByProviderId(providerId: string): Promise<Result<void, AppError>> {
        return this.transactional(async (self) => {
            const removed = await self.modelRepository.deleteByParams({ providerId });
            if (!removed.ok) {
                return Result.err(removed.error);
            }
            return Result.ok(undefined);
        });
    }

    async queryContextWindowById(savedModelId: string): Promise<Result<number | null, AppError>> {
        const saved = await this.queryById(savedModelId);
        if (!saved.ok) {
            return Result.err(saved.error);
        }
        return Result.ok(saved.value != null ? ModelSettings.contextWindowTokens(saved.value.settings) : null);
    }

    async queryTokenCounterModeById(savedModelId: string): Promise<Result<TokenizerOverride, AppError>> {
        const saved = await this.queryById(savedModelId);
        if (!saved.ok) {
            return Result.err(saved.error);
        }
        return Result.ok(saved.value != null ? ModelSettings.tokenCounterMode(saved.value.settings) : "auto");
    }

    async modelPickerRows(params: ModelSelectionParams): Promise<Result<ModelPickerRows, AppError>> {
        const listed = await this.providerManager.queryAll();
        if (!listed.ok) {
            return Result.err(listed.error);
        }
        const providers = listed.value;
        const providerIds = providers.map((provider) => provider.id);
        let enabledResult: Result<Model[], AppError>;
        if (providerIds.length === 0) {
            enabledResult = Result.ok([]);
        } else {
            enabledResult = await this.modelRepository.queryByParams({ providerIds, enabled: true });
        }
        if (!enabledResult.ok) {
            return Result.err(enabledResult.error);
        }
        const rows = ModelRowBuilder.buildRows(providers, enabledResult.value);
        let currentModel: ModelPickerCurrentDto | undefined;
        if (params.currentId != null) {
            const saved = await this.queryById(params.currentId);
            if (!saved.ok) {
                return Result.err(saved.error);
            }
            if (saved.value != null) {
                const provider = await this.providerManager.queryById(saved.value.providerId);
                if (!provider.ok) {
                    return Result.err(provider.error);
                }
                currentModel = ModelRowBuilder.formatCurrent(provider.value.displayName, saved.value);
            }
        }
        if (params.selectedId != null && !rows.some((row) => row.savedModelId === params.selectedId)) {
            const saved = await this.queryById(params.selectedId);
            if (saved.ok && saved.value != null) {
                const providerDisplayName = ModelRowBuilder.displayNameOf(providers, saved.value.providerId);
                rows.push(ModelRowBuilder.formatDisabledRow(providerDisplayName, saved.value));
            }
        }
        return Result.ok({ rows, currentId: params.currentId, currentModel, selectedId: params.selectedId });
    }

    async updateDefaultById(savedModelId: string): Promise<Result<void, AppError>> {
        const saved = await this.queryById(savedModelId);
        if (!saved.ok) {
            return Result.err(saved.error);
        }
        if (saved.value == null) {
            const failure: Result<void, AppError> = Result.err(new AppError("PROVIDER_NOT_FOUND", { detail: `Saved model not found: ${savedModelId}`, modelId: savedModelId }));
            return failure;
        }
        if (!saved.value.enabled) {
            return Result.err(new AppError("PROVIDER_MODEL_UNAVAILABLE", { modelId: saved.value.id, model_label: saved.value.modelName }));
        }
        return this.persistentState.setCurrentModelId(saved.value.id);
    }

    /** 把改动的几列写库，返回改完的实体。 */
    private async writeUpdate(existing: Model, changes: { modelName?: string; enabled?: boolean; settings?: ModelSettings; updatedAtMs: number }): Promise<Result<Model, AppError>> {
        const stored = await this.modelRepository.updateByParams({ id: existing.id, ...changes });
        if (!stored.ok) {
            return Result.err(stored.error);
        }
        return Result.ok(existing.withChanges(changes));
    }
}
