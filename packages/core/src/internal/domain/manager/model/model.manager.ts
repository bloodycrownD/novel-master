/**
 * 已保存模型管理器：模型行增删改、开关与按服务商查询，外加每个模型的设置（上下文窗口、
 * 采样参数）和模型选择器（选择器行装配、默认模型指针）。
 *
 * @module domain/manager/model/model.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { createTranslator, type MessageLike } from "@/api/common/i18n/index.js";
import { CORE_CATALOGS } from "@/api/common/i18n/generated-catalog.js";
import { Model } from "@/api/model/provider/model.js";
import { ModelDisplayName } from "@/api/model/provider/format-model-display-name.js";
import { ModelSettings } from "@/api/model/provider/model-settings.js";
import { ModelDefaultSettingsFactory } from "@/internal/domain/component/model/model-default-settings.factory.js";
import type { CreateModelInput, ModelQueryParams, UpdateModelInput } from "@/internal/domain/model/model/model-service-types.js";
import { ModelIdCodec } from "@/internal/domain/component/model/model-id.codec.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { ModelPickerRow } from "@/internal/domain/model/model/model-picker.js";
import { ModelSettingsJson } from "@/internal/domain/model/provider/model-settings-from-json.js";

const coreT = createTranslator(CORE_CATALOGS, "zh-CN") as (message: MessageLike) => string;

/** 同一服务商下已经有这个模型名时报错；改名字时传 modelId，排除它自己。 */
const DUPLICATE = "PROVIDER_MODEL_NAME_DUPLICATE";

export class ModelManager extends BaseManager {
    protected readonly row = "modelManager";

    private get modelRepository() { return this.container.get("modelRepository"); }
    private get providerManager() { return this.container.get("providerManager"); }
    private get persistentState() { return this.container.get("persistentStateRepository"); }
    private get sessionManager() { return this.container.get("sessionManager"); }
    private get agentManager() { return this.container.get("agentManager"); }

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

    /**
     * 会话现在该用的模型：会话绑定的智能体有有效定义就用定义上 pin 的模型，
     * 否则用会话记录的兜底模型。会话不存在、会话没绑智能体、两边都没配模型、
     * 模型查不到，一律报错。
     */
    async queryBySession(sessionId: string): Promise<Result<Model, AppError>> {
        const foundSession = await this.sessionManager.queryById(sessionId);
        if (!foundSession.ok) {
            return Result.err(foundSession.error);
        }
        if (foundSession.value == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        const { projectId, agentId, modelId: fallbackModelId } = foundSession.value;
        if (agentId == null) {
            return Result.err(new AppError("AGENT_NOT_CONFIGURED"));
        }
        const definition = await this.agentManager.queryMergedById(projectId, agentId);
        if (!definition.ok) {
            return Result.err(definition.error);
        }
        const modelId = definition.value?.model || fallbackModelId;
        if (modelId == null || modelId === "") {
            return Result.err(new AppError("AGENT_MODEL_NOT_SET"));
        }
        const found = await this.queryById(modelId);
        if (!found.ok) {
            return Result.err(found.error);
        }
        if (found.value == null) {
            return Result.err(new AppError("AGENT_MODEL_NOT_SET"));
        }
        return Result.ok(found.value);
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
            const persistedModelName = trimmedModelName ?? normalizedVendorModelId;
            const clashed = await self.modelRepository.queryByParams({ providerId, modelName: persistedModelName });
            if (!clashed.ok) {
                return Result.err(clashed.error);
            }
            if (clashed.value.length !== 0) {
                const failure: Result<Model, AppError> = Result.err(new AppError(DUPLICATE, { detail: `Model name already used under this provider: ${persistedModelName}`, modelId: clashed.value[0].id, providerId }));
                return failure;
            }
            const model = new Model(providerId, normalizedVendorModelId, persistedModelName, ModelDefaultSettingsFactory.of(normalizedVendorModelId));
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
            if (trimmedModelName != null && trimmedModelName !== existing.modelName) {
                const clashed = await self.modelRepository.queryByParams({ providerId: existing.providerId, modelName: trimmedModelName });
                if (!clashed.ok) {
                    return Result.err(clashed.error);
                }
                if (clashed.value.length !== 0) {
                    const failure: Result<Model, AppError> = Result.err(new AppError(DUPLICATE, { detail: `Model name already used under this provider: ${trimmedModelName}`, modelId: clashed.value[0].id, providerId: existing.providerId }));
                    return failure;
                }
            }
            const updatedAtMs = Date.now();
            if (settings == null && resetContextWindow !== true) {
                const changes = { modelName: trimmedModelName, enabled, updatedAtMs };
                const stored = await self.modelRepository.updateByParams({ id: existing.id, ...changes });
                if (!stored.ok) {
                    return Result.err(stored.error);
                }
                return Result.ok(existing.withChanges(changes));
            }
            const defaults = ModelDefaultSettingsFactory.of(existing.vendorModelId);
            const patch = resetContextWindow === true ? { ...settings, contextWindowTokens: defaults.internal.contextWindowTokens } : (settings ?? {});
            const windowTokens = patch.contextWindowTokens;
            if (windowTokens != null && (!Number.isInteger(windowTokens) || windowTokens <= 0)) {
                const failure: Result<Model, AppError> = Result.err(new AppError("PROVIDER_INVALID_ARGUMENT", { detail: "contextWindowTokens must be a positive integer", modelId: savedModelId, providerId: existing.providerId }));
                return failure;
            }
            const merged = ModelSettings.applyPatch(existing.settings, patch);
            const persistable = ModelSettingsJson.assertPersistable(merged);
            if (!persistable.ok) {
                const failure: Result<Model, AppError> = Result.err(new AppError("PROVIDER_INVALID_ARGUMENT", { detail: persistable.error.message }));
                return failure;
            }
            const changes = { modelName: trimmedModelName, enabled, settings: merged, updatedAtMs };
            const stored = await self.modelRepository.updateByParams({ id: existing.id, ...changes });
            if (!stored.ok) {
                return Result.err(stored.error);
            }
            return Result.ok(existing.withChanges(changes));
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

    /** 下拉选项框要的行：所有服务商下已启用的模型，按显示名排序。 */
    async queryValidModels(): Promise<Result<ModelPickerRow[], AppError>> {
        const listed = await this.providerManager.queryAll();
        if (!listed.ok) {
            return Result.err(listed.error);
        }
        const enabled = await this.modelRepository.queryByParams({ enabled: true });
        if (!enabled.ok) {
            return Result.err(enabled.error);
        }
        const providerNames = new Map(listed.value.map((provider) => [provider.id, provider.displayName]));
        const rows = enabled.value.map((model) => ({ savedModelId: model.id, label: ModelDisplayName.format(providerNames.get(model.providerId) ?? coreT({ key: "ui.provider.unknown_provider" }), model.modelName) }));
        rows.sort((x, y) => x.label.localeCompare(y.label, "zh-CN"));
        return Result.ok(rows);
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
}
