/**
 * Provider model suggestions and saved models（变更点 4：单功能业务进 manager/provider）。
 *
 * @module domain/manager/provider/provider-model.service
 */

import { Random } from "@/api/common/random.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { ModelSuggestion } from "@/internal/domain/model/provider/model-suggestion.js";
import type { SavedModel } from "@/api/model/provider/saved-model.js";
import type { AbortScope } from "@/api/model/abort/abort-scope.js";
import { AbortScopeFactory } from "@/internal/domain/component/abort/create-abort-scope.js";
import { DefaultSavedModelSettings } from "@/internal/domain/manager/provider/default-saved-model-settings.manager.js";
import { SavedModelSettings, type SavedModelSettingsPatch } from "@/api/model/provider/saved-model-settings.js";
import { SavedModelSettingsJson } from "@/internal/domain/model/provider/saved-model-settings-from-json.js";
import { TokenCounterModePref } from "@/internal/domain/model/tokenizer/read-token-counter-mode-pref.js";
import { TokenCounterMode } from "./resolve-token-counter-mode-for-model.service.js";
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";
import { ProviderApiKey } from "@/internal/domain/manager/provider/resolve-provider-api-key.manager.js";
import { SavedModelUuid } from "@/internal/domain/manager/provider/assert-saved-model-uuid.manager.js";
import type { ProviderRepository } from "@/internal/domain/repo/provider/port/provider.port.js";
import type { ModelSuggestionRepository } from "@/internal/domain/repo/provider/port/model-suggestion.port.js";
import type { SavedModelRepository } from "@/internal/domain/repo/provider/port/saved-model.port.js";
import { Registry } from "@/internal/domain/repo/llm/registry.js";
import type { SecretStore } from "@/internal/domain/model/sksp/secret-store.js";
import { ApplicationModelId } from "@/internal/domain/component/provider/application-model-id.js";
import type { ProviderManager } from "@/internal/domain/manager/provider/provider.manager.js";
import type { ProviderModelService } from "../port/provider-model.port.js";

interface DefaultProviderModelServiceDeps {
    readonly providers: ProviderManager;
    readonly providerRepo: ProviderRepository;
    readonly suggestions: ModelSuggestionRepository;
    readonly savedModels: SavedModelRepository;
    readonly secretStore: SecretStore;
}

/** 解包 domain 的 Result，保持 service 对 app 的 AppError 契约（五期门⑦走返回值）。 */
async function requireSavedModel(savedModelId: string, savedModels: SavedModelRepository): Promise<Result<SavedModel, AppError>> {
    const asserted = await SavedModelUuid.assert(savedModelId, savedModels);
    if (!asserted.ok) {
        return Result.err(new AppError("PROVIDER_INVALID_SAVED_MODEL_ID", { detail: asserted.error.message, modelId: savedModelId }));
    }
    return Result.ok(asserted.value);
}

/** Model suggestion and saved-model service. */
export class DefaultProviderModelService implements ProviderModelService {
    constructor(private readonly deps: DefaultProviderModelServiceDeps) {}

    async suggestList(providerId: string): Promise<Result<ModelSuggestion[], AppError>> {
        const got = await this.deps.providers.get(providerId);
        if (!got.ok) return Result.err(got.error);
        const listed = await this.deps.suggestions.listByProvider(providerId);
        if (!listed.ok) return Result.err(listed.error);
        return Result.ok(listed.value);
    }

    async fetch(providerId: string, scope?: AbortScope): Promise<Result<void, AppError>> {
        const got = await this.deps.providers.get(providerId);
        if (!got.ok) return Result.err(got.error);
        const provider = got.value;
        const apiKeyResult = await ProviderApiKey.resolve(provider, this.deps.secretStore);
        if (!apiKeyResult.ok) {
            return Result.err(new AppError("PROVIDER_API_KEY_NOT_SET", { detail: apiKeyResult.error.message, providerId }));
        }
        const apiKey = apiKeyResult.value;
        const adapter = Registry.getProtocolAdapter(provider.protocol);
        // 缺省 scope = 不可取消（CLI / 旧调用点）；desktop handler 会传入带 deadline 的 scope。
        const result = await adapter.listModels({ baseUrl: provider.baseUrl, apiKey, extraHeaders: provider.headers, scope: scope ?? AbortScopeFactory.create() });

        const seen = new Set<string>();
        for (const m of result.models) {
            const vendorModelId = ApplicationModelId.normalizeVendorModelId(providerId, m.vendorModelId);
            seen.add(vendorModelId);
            await this.deps.suggestions.upsert({
                providerId,
                vendorModelId,
                displayName: m.displayName ?? null,
                stale: false,
                lastSeenAtMs: Date.now(),
            });
        }
        await this.deps.suggestions.markStaleExcept(providerId, seen);
        return Result.ok(undefined);
    }

    async save(providerId: string, vendorModelId: string, modelName?: string): Promise<Result<SavedModel, AppError>> {
        const got = await this.deps.providers.get(providerId);
        if (!got.ok) return Result.err(got.error);
        const normalizedVendorModelId = ApplicationModelId.normalizeVendorModelId(providerId, vendorModelId);
        const trimmedModelName = modelName?.trim();
        if (trimmedModelName != null && trimmedModelName.length === 0) return Result.err(new AppError("PROVIDER_INVALID_MODEL_NAME", { detail: "modelName must not be empty" }));
        const persistedModelName = trimmedModelName ?? normalizedVendorModelId;
        const now = Date.now();
        const model: SavedModel = {
            id: Random.uuid(),
            providerId,
            vendorModelId: normalizedVendorModelId,
            modelName: persistedModelName,
            settings: DefaultSavedModelSettings.of(normalizedVendorModelId),
            enabled: true,
            createdAtMs: now,
            updatedAtMs: now,
        };
        await this.deps.savedModels.insert(model);
        return Result.ok(model);
    }

    async savedList(providerId: string): Promise<Result<SavedModel[], AppError>> {
        const got = await this.deps.providers.get(providerId);
        if (!got.ok) return Result.err(got.error);
        const listed = await this.deps.savedModels.listByProvider(providerId);
        if (!listed.ok) return Result.err(listed.error);
        return Result.ok(listed.value);
    }

    /** nm-style: keep-public — ProviderModelService 端口契约（spec model-enable-toggle §5.2）：
     * 可选列表读口，desktop modelListPicker 与 mobile ModelPickerModal 由后续两端节点接线消费。 */
    async selectableList(providerId: string): Promise<Result<SavedModel[], AppError>> {
        const listed = await this.savedList(providerId);
        if (!listed.ok) return Result.err(listed.error);
        return Result.ok(listed.value.filter((m) => m.enabled));
    }

    async editSaved(savedModelId: string, modelName?: string): Promise<Result<SavedModel, AppError>> {
        const found = await requireSavedModel(savedModelId, this.deps.savedModels);
        if (!found.ok) return Result.err(found.error);
        const existing = found.value;
        let nextModelName = existing.modelName;
        if (modelName === null) {
            return Result.err(new AppError("PROVIDER_INVALID_MODEL_NAME", { detail: "modelName must not be empty", modelId: savedModelId }));
        }
        if (modelName !== undefined) {
            const trimmed = modelName.trim();
            if (trimmed.length === 0) {
                return Result.err(new AppError("PROVIDER_INVALID_MODEL_NAME", { detail: "modelName must not be empty", modelId: savedModelId }));
            }
            nextModelName = trimmed;
        }
        const updated: SavedModel = {
            ...existing,
            modelName: nextModelName,
            updatedAtMs: Date.now(),
        };
        await this.deps.savedModels.updateById(updated);
        return Result.ok(updated);
    }

    async deleteSaved(savedModelId: string): Promise<Result<void, AppError>> {
        const found = await requireSavedModel(savedModelId, this.deps.savedModels);
        if (!found.ok) return Result.err(found.error);
        const ok = await this.deps.savedModels.deleteById(savedModelId);
        if (!ok) {
            return Result.err(new AppError("PROVIDER_NOT_FOUND", { detail: `Saved model not found: ${savedModelId}`, modelId: savedModelId }));
        }
        return Result.ok(undefined);
    }

    async setEnabled(savedModelId: string, enabled: boolean): Promise<Result<SavedModel, AppError>> {
        const found = await requireSavedModel(savedModelId, this.deps.savedModels);
        if (!found.ok) return Result.err(found.error);
        // requireSavedModel / SavedModelUuid.assert 被管理操作共用，不做 enabled 前置校验——
        // 否则关闭的模型连「重新打开」都做不到。执行路径的 enabled 检查在
        // model-request.service 与 agent-runner 前奏。
        const updated: SavedModel = { ...found.value, enabled, updatedAtMs: Date.now() };
        await this.deps.savedModels.updateById(updated);
        return Result.ok(updated);
    }

    async updateSettings(savedModelId: string, patch: SavedModelSettingsPatch): Promise<Result<SavedModel, AppError>> {
        const found = await requireSavedModel(savedModelId, this.deps.savedModels);
        if (!found.ok) return Result.err(found.error);
        const existing = found.value;

        if (patch.contextWindowTokens != null && (!Number.isInteger(patch.contextWindowTokens) || patch.contextWindowTokens <= 0)) {
            return Result.err(new AppError("PROVIDER_INVALID_ARGUMENT", { detail: "contextWindowTokens must be a positive integer", modelId: savedModelId, providerId: existing.providerId }));
        }

        if (patch.tokenCounterMode != null && !TokenCounterModePref.isValid(patch.tokenCounterMode)) {
            return Result.err(new AppError("PROVIDER_INVALID_ARGUMENT", { detail: `Invalid tokenCounterMode: ${patch.tokenCounterMode}`, modelId: savedModelId, providerId: existing.providerId }));
        }

        const mergedSettings = SavedModelSettings.applyPatch(existing.settings, patch);
        const persistable = SavedModelSettingsJson.assertPersistable(mergedSettings);
        if (!persistable.ok) {
            return Result.err(new AppError("PROVIDER_INVALID_ARGUMENT", { detail: persistable.error.message }));
        }

        const updated: SavedModel = {
            ...existing,
            settings: mergedSettings,
            updatedAtMs: Date.now(),
        };

        await this.deps.savedModels.updateById(updated);
        return Result.ok(updated);
    }

    async resetContextWindowToDefault(savedModelId: string): Promise<Result<SavedModel, AppError>> {
        const found = await requireSavedModel(savedModelId, this.deps.savedModels);
        if (!found.ok) return Result.err(found.error);
        const existing = found.value;
        const defaults = DefaultSavedModelSettings.of(existing.vendorModelId);
        return this.updateSettings(savedModelId, {
            contextWindowTokens: defaults.internal.contextWindowTokens,
        });
    }

    async getSavedById(savedModelId: string): Promise<Result<SavedModel | null, AppError>> {
        const saved = await this.deps.savedModels.findById(savedModelId);
        if (!saved.ok) return Result.err(saved.error);
        return Result.ok(saved.value);
    }

    async getContextWindow(savedModelId: string): Promise<Result<number | null, AppError>> {
        const saved = await this.getSavedById(savedModelId);
        if (!saved.ok) return Result.err(saved.error);
        return Result.ok(saved.value != null ? SavedModelSettings.contextWindowTokens(saved.value.settings) : null);
    }

    async getTokenCounterMode(savedModelId: string): Promise<Result<TokenizerOverride, AppError>> {
        const saved = await this.getSavedById(savedModelId);
        if (!saved.ok) return Result.err(saved.error);
        return Result.ok(saved.value != null ? SavedModelSettings.tokenCounterMode(saved.value.settings) : "auto");
    }

    async resolveTokenCounterMode(savedModelId: string | null | undefined): Promise<Result<TokenizerOverride, AppError>> {
        return TokenCounterMode.resolveForModel(this, savedModelId);
    }

    async assertSavedModelUuid(savedModelId: string, savedModels: SavedModelRepository): Promise<Result<SavedModel, AppError>> {
        return SavedModelUuid.assert(savedModelId, savedModels);
    }
}
