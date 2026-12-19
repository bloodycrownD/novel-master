/**
 * 已保存模型管理器：模型行增删改、开关与按服务商查询。
 *
 * @module domain/manager/provider/saved-model.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Random } from "@/api/common/util/random.js";
import type { SavedModel } from "@/api/model/provider/saved-model.js";
import { ApplicationModelIdCodec } from "@/internal/domain/component/provider/application-model-id.codec.js";
import { SavedModelInputValidator } from "@/internal/domain/component/provider/saved-model-input.validator.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { SavedModelChanges } from "@/internal/domain/repository/provider/port/saved-model.port.js";
import type { SavedModelQueryParams } from "@/internal/domain/repository/provider/port/saved-model.port.js";

export class SavedModelManager extends BaseManager {
    protected readonly row = "savedModelManager";

    private get savedModelRepository() { return this.container.get("savedModelRepository"); }
    private get providerManager() { return this.container.get("providerManager"); }
    private get defaultSettings() { return this.container.get("defaultSavedModelSettings"); }

    queryByParams(params: SavedModelQueryParams): Promise<Result<SavedModel[], AppError>> {
        return this.savedModelRepository.queryByParams(params);
    }

    queryById(savedModelId: string): Promise<Result<SavedModel | null, AppError>> {
        return this.savedModelRepository.queryById(savedModelId);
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
        const saved = await this.savedModelRepository.queryById(format.value);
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
            const normalizedVendorModelId = ApplicationModelIdCodec.normalizeVendorModelId(providerId, vendorModelId);
            const trimmedModelName = modelName?.trim();
            if (trimmedModelName == null || trimmedModelName.length !== 0) {
                const persistedModelName = trimmedModelName ?? normalizedVendorModelId;
                const now = Date.now();
                const model: SavedModel = {
                    id: Random.uuid(),
                    providerId,
                    vendorModelId: normalizedVendorModelId,
                    modelName: persistedModelName,
                    settings: self.defaultSettings.of(normalizedVendorModelId),
                    enabled: true,
                    createdAtMs: now,
                    updatedAtMs: now,
                };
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
            const updated: SavedModel = { ...existing, modelName: name.value, updatedAtMs: Date.now() };
            const stored = await self.savedModelRepository.updateById(savedModelId, new SavedModelChanges(updated.modelName, updated.settings, updated.enabled, updated.updatedAtMs));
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
            const deleted = await self.savedModelRepository.deleteById(savedModelId);
            if (!deleted.ok) {
                return Result.err(deleted.error);
            }
            if (!deleted.value) {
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
            const removed = await self.savedModelRepository.deleteByProviderId(providerId);
            if (!removed.ok) {
                return Result.err(removed.error);
            }
            return Result.ok(undefined);
        });
    }

    private async updateEnabledById(savedModelId: string, enabled: boolean): Promise<Result<SavedModel, AppError>> {
        return this.transactional(async (self) => {
            const found = await self.queryValidatedById(savedModelId);
            if (!found.ok) {
                return Result.err(found.error);
            }
            const updated: SavedModel = { ...found.value, enabled, updatedAtMs: Date.now() };
            const stored = await self.savedModelRepository.updateById(savedModelId, new SavedModelChanges(updated.modelName, updated.settings, updated.enabled, updated.updatedAtMs));
            if (!stored.ok) {
                return Result.err(stored.error);
            }
            return Result.ok(updated);
        });
    }
}
