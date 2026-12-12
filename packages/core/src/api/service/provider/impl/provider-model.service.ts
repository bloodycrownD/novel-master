/**
 * Provider model suggestions and saved models。
 *
 * 对象装配（拍板②③）：依赖构造参数随登记表 providerModels 行体
 * `() => new DefaultProviderModelService()` 撤下——条目与行在类内经取值属性取：
 * 两个管理器住内部行（providerManager / providerModelManager，无内存状态，行间取
 * 与原每次现取一致）；saved-model 仓储经内部行 repos 按当代连接现取；suggestion
 * 仓储按 kkv 现造（仓储类本轮不改，方法内现造与原 getter 现造一致）；
 * 取消登记表是有状态的（在途 fetch 登记 / cancelPull 命中同一份），住内部行
 * providerModelsAbortRegistry（非常驻，与原实例内 memo 的每代语义一致）。
 *
 * @module domain/manager/provider/provider-model.service
 */

import { CoreInternal } from "@/api/registry/core-internal.js";
import { Random } from "@/api/common/random.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { ModelSuggestion } from "@/internal/domain/model/provider/model-suggestion.js";
import type { SavedModel } from "@/api/model/provider/saved-model.js";
import type { AbortScope } from "@/api/model/abort/abort-scope.js";
import { ABORT_KEY } from "@/api/model/abort/abort-key.js";
import { AbortError } from "@/internal/infra/abort/create-abort-error.js";
import { AbortScopeFactory } from "@/internal/domain/component/abort/create-abort-scope.js";
import { DefaultSavedModelSettings } from "@/internal/domain/manager/provider/default-saved-model-settings.manager.js";
import { SavedModelSettings, type SavedModelSettingsPatch } from "@/api/model/provider/saved-model-settings.js";
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";
import { ProviderApiKey } from "@/internal/domain/manager/provider/resolve-provider-api-key.manager.js";
import { SavedModelUuid } from "@/internal/domain/manager/provider/assert-saved-model-uuid.manager.js";
import type { ModelPickerRows } from "@/internal/domain/manager/provider/provider-model.manager.js";
import type { SavedModelRepository } from "@/internal/domain/repo/provider/port/saved-model.port.js";
import { Registry } from "@/internal/domain/repo/llm/registry.js";
import { KkvModelSuggestionRepository } from "@/internal/domain/repo/provider/impl/kkv-model-suggestion.repository.js";
import { SqliteSavedModelRepository } from "@/internal/domain/repo/provider/impl/sqlite-saved-model.repository.js";
import { ApplicationModelId } from "@/internal/domain/component/provider/application-model-id.js";
import type { ProviderModelFetchCancel, ProviderModelService } from "../port/provider-model.port.js";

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
    // —— 依赖取值属性（对象装配拍板②）：条目与行在用的时候才经 CoreInternal 取 ——

    private get kkv() { return CoreInternal.get("kkv"); }
    private get secretStore() { return CoreInternal.get("secretStore"); }
    private get repos() { return CoreInternal.get("repos"); }

    /** provider 配置管理器（内部行 providerManager，无内存状态）。 */
    private get providers() { return CoreInternal.get("providerManager"); }

    /** R19/§5.3 编排管理器（内部行 providerModelManager，已无参；state 带 sessionKkv 的装配在管理器类内取值属性）。 */
    private get providerModelManager() { return CoreInternal.get("providerModelManager"); }

    /** 取消登记表（裁决②收进核心；内部行 providerModelsAbortRegistry）：在途 fetch 登记 / cancelPull 命中同一份，非常驻行与原实例内 memo 的每代语义一致。 */
    private get abortRegistry() { return CoreInternal.get("providerModelsAbortRegistry"); }

    async suggestList(providerId: string): Promise<Result<ModelSuggestion[], AppError>> {
        const got = await this.providers.get(providerId);
        if (!got.ok) return Result.err(got.error);
        const listed = await new KkvModelSuggestionRepository(this.kkv).listByProvider(providerId);
        if (!listed.ok) return Result.err(listed.error);
        return Result.ok(listed.value);
    }

    async fetch(providerId: string, scope?: AbortScope, cancel?: ProviderModelFetchCancel): Promise<Result<void, AppError>> {
        // cancel 参数（service-rules §二取消策略参数定案）：核心自建 scope 并按
        // ABORT_KEY.providerModels(providerId) 登记 / finally 反注册；scope 直通
        // （mobile / CLI）不触碰登记表；两者同传时 scope 优先、cancel 忽略。
        let managed: AbortScope | null = null;
        if (scope == null && cancel != null) {
            managed = AbortScopeFactory.create(cancel.timeoutMs !== undefined ? { timeoutMs: cancel.timeoutMs } : {});
            const key = ABORT_KEY.providerModels(providerId);
            if (cancel.exclusive === true) {
                if (!this.abortRegistry.tryRegister(key, managed)) {
                    managed.dispose();
                    return Result.err(cancel.conflictError ?? new AppError("PROVIDER_MODELS_IN_FLIGHT", { detail: key }));
                }
            } else {
                this.abortRegistry.register(key, managed);
            }
        }
        const effective = scope ?? managed ?? AbortScopeFactory.create();
        try {
            // 请求前检查点（desktop doFetch 现值同款）。
            // nm-throw: keep — 取消是控制流不是业务失败：AbortError 沿 reject 通道上行、不进 Result
            // （model-request.manager 同款约定）；依赖方 desktop formatIpcError 映射 IPC_ABORTED，
            // mobile / CLI 不传 cancel（本分支不可达）。
            if (managed?.checkpoint() != null) throw AbortError.create();
            const got = await this.providers.get(providerId);
            if (!got.ok) return Result.err(got.error);
            const provider = got.value;
            const apiKeyResult = await ProviderApiKey.resolve(provider, this.secretStore);
            if (!apiKeyResult.ok) {
                return Result.err(new AppError("PROVIDER_API_KEY_NOT_SET", { detail: apiKeyResult.error.message, providerId }));
            }
            const apiKey = apiKeyResult.value;
            const adapter = Registry.getProtocolAdapter(provider.protocol);
            // 缺省 scope = 不可取消（CLI / 旧调用点）；desktop handler 会传入带 deadline 的 scope。
            const result = await adapter.listModels({ baseUrl: provider.baseUrl, apiKey, extraHeaders: provider.headers, scope: effective });

            const seen = new Set<string>();
            for (const m of result.models) {
                const vendorModelId = ApplicationModelId.normalizeVendorModelId(providerId, m.vendorModelId);
                seen.add(vendorModelId);
                await new KkvModelSuggestionRepository(this.kkv).upsert({
                    providerId,
                    vendorModelId,
                    displayName: m.displayName ?? null,
                    stale: false,
                    lastSeenAtMs: Date.now(),
                });
            }
            await new KkvModelSuggestionRepository(this.kkv).markStaleExcept(providerId, seen);
            // 请求后检查点（desktop doFetch 现值同款）。
            // nm-throw: keep — 同上：取消沿 reject 通道上行，不进 Result。
            if (managed?.checkpoint() != null) throw AbortError.create();
            return Result.ok(undefined);
        } finally {
            if (managed != null) {
                this.abortRegistry.unregister(ABORT_KEY.providerModels(providerId), managed);
                managed.dispose();
            }
        }
    }

    async save(providerId: string, vendorModelId: string, modelName?: string): Promise<Result<SavedModel, AppError>> {
        const got = await this.providers.get(providerId);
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
        await this.repos.get(SqliteSavedModelRepository).insert(model);
        return Result.ok(model);
    }

    async savedList(providerId: string): Promise<Result<SavedModel[], AppError>> {
        const got = await this.providers.get(providerId);
        if (!got.ok) return Result.err(got.error);
        const listed = await this.repos.get(SqliteSavedModelRepository).listByProvider(providerId);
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
        const found = await requireSavedModel(savedModelId, this.repos.get(SqliteSavedModelRepository));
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
        await this.repos.get(SqliteSavedModelRepository).updateById(updated);
        return Result.ok(updated);
    }

    async deleteSaved(savedModelId: string): Promise<Result<void, AppError>> {
        const found = await requireSavedModel(savedModelId, this.repos.get(SqliteSavedModelRepository));
        if (!found.ok) return Result.err(found.error);
        const ok = await this.repos.get(SqliteSavedModelRepository).deleteById(savedModelId);
        if (!ok) {
            return Result.err(new AppError("PROVIDER_NOT_FOUND", { detail: `Saved model not found: ${savedModelId}`, modelId: savedModelId }));
        }
        return Result.ok(undefined);
    }

    async setEnabled(savedModelId: string, enabled: boolean): Promise<Result<SavedModel, AppError>> {
        const found = await requireSavedModel(savedModelId, this.repos.get(SqliteSavedModelRepository));
        if (!found.ok) return Result.err(found.error);
        // requireSavedModel / SavedModelUuid.assert 被管理操作共用，不做 enabled 前置校验——
        // 否则关闭的模型连「重新打开」都做不到。执行路径的 enabled 检查在
        // model-request.service 与 agent-runner 前奏。
        const updated: SavedModel = { ...found.value, enabled, updatedAtMs: Date.now() };
        await this.repos.get(SqliteSavedModelRepository).updateById(updated);
        return Result.ok(updated);
    }

    async updateSettings(savedModelId: string, patch: SavedModelSettingsPatch): Promise<Result<SavedModel, AppError>> {
        // §5.3：校验与合并编排住管理器，服务逐方法转调（contextWindowTokens 正整数、
        // tokenCounterMode 合法键、persistable 断言三段不变）。
        return this.providerModelManager.updateSettings(savedModelId, patch);
    }

    async resetContextWindowToDefault(savedModelId: string): Promise<Result<SavedModel, AppError>> {
        const found = await requireSavedModel(savedModelId, this.repos.get(SqliteSavedModelRepository));
        if (!found.ok) return Result.err(found.error);
        const existing = found.value;
        const defaults = DefaultSavedModelSettings.of(existing.vendorModelId);
        return this.updateSettings(savedModelId, {
            contextWindowTokens: defaults.internal.contextWindowTokens,
        });
    }

    async getSavedById(savedModelId: string): Promise<Result<SavedModel | null, AppError>> {
        const saved = await this.repos.get(SqliteSavedModelRepository).findById(savedModelId);
        if (!saved.ok) return Result.err(saved.error);
        return Result.ok(saved.value);
    }

    async getContextWindow(savedModelId: string): Promise<Result<number | null, AppError>> {
        const saved = await this.getSavedById(savedModelId);
        if (!saved.ok) return Result.err(saved.error);
        return Result.ok(saved.value != null ? SavedModelSettings.contextWindowTokens(saved.value.settings) : null);
    }

    // nm-style: keep-public — ProviderModelService 端口方法（provider-model.port 声明）：
    // token counter 模式读口经 SavedModelSettings 解析，compaction 工厂与测试经端口消费。
    async getTokenCounterMode(savedModelId: string): Promise<Result<TokenizerOverride, AppError>> {
        const saved = await this.getSavedById(savedModelId);
        if (!saved.ok) return Result.err(saved.error);
        return Result.ok(saved.value != null ? SavedModelSettings.tokenCounterMode(saved.value.settings) : "auto");
    }

    async assertSavedModelUuid(savedModelId: string): Promise<Result<SavedModel, AppError>> {
        return SavedModelUuid.assert(savedModelId, this.repos.get(SqliteSavedModelRepository));
    }

    async modelPickerRows(params: { currentId?: string; selectedId?: string }): Promise<Result<ModelPickerRows, AppError>> {
        // R19：三处镜像（desktop modelListPicker/modelSetCurrent、mobile ModelPickerModal/
        // useAgentEditorFormState）合并后的一份拼行编排，住管理器；返回形状是两端口形状的超集。
        return this.providerModelManager.modelPickerRows(params);
    }

    async setDefaultModel(params: { savedModelId: string }): Promise<Result<void, AppError>> {
        // 裁决⑦：enabled 校验统一进核心（错误键 PROVIDER_MODEL_UNAVAILABLE），两端都生效。
        return this.providerModelManager.setDefaultModel(params);
    }

    /** 取消在途模型拉取（spec §二取消成员，kind `models`）：无在途登记时注册表静默 no-op。 */
    // nm-style: keep-public — 端口成员：唯一生产调用方在 desktop IPC（run-abort.ts 经 rt.providerModels 消费），abortRegistry 与 ABORT_KEY 是 core 内部依赖不出端口，跨层薄门面保留。
    cancelPull(providerId: string): void {
        this.abortRegistry.abort(ABORT_KEY.providerModels(providerId));
    }
}
