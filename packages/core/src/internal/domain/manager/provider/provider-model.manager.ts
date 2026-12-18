/**
 * Provider model 域业务编排管理器（service-rules §二 R19 + §5.3）：模型选择器行拼装、
 * 设默认模型校验与 saved model 设置更新三段编排自 api/service/provider/impl 收进本层，
 * 服务逐方法转调。选择器行返回形状是两端口形状的超集（spec §二 R19 定死）：
 * desktop 读 currentId/currentModel、mobile 读 selectedId，duplicate 查重 subtitle、
 * 关闭态插回全部进核心，两端行为逐分支不变。
 *
 * 行排序口径定死 `"zh-CN"`（跨宿主确定）：desktop 现值即 zh-CN，mobile 现值为
 * 默认 locale——单一 rows 数组无法同时满足两端，核心取 zh-CN，mobile CJK
 * tie-break 的潜在微差记偏差上报（清点差异 #3）。
 *
 * @module domain/manager/provider/provider-model.manager
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { createTranslator, type MessageLike } from "@/api/common/i18n/index.js";
import { CORE_CATALOGS } from "@/api/common/i18n/generated-catalog.js";
import { SavedModelDisplayName } from "@/api/model/provider/format-saved-model-display-name.js";
import type { SavedModel } from "@/api/model/provider/saved-model.js";
import { SavedModelSettings, type SavedModelSettingsPatch } from "@/api/model/provider/saved-model-settings.js";
import { SavedModelSettingsJson } from "@/internal/domain/model/provider/saved-model-settings-from-json.js";
import { TokenCounterModePref } from "@/internal/domain/model/tokenizer/read-token-counter-mode-pref.js";
import { ProviderManager } from "@/internal/domain/manager/provider/provider.manager.js";
import { SqliteSavedModelRepository } from "@/internal/domain/repository/provider/impl/sqlite-saved-model.repository.js";
import { Random } from "@/api/common/util/random.js";
import { ABORT_KEY } from "@/api/model/abort/abort-key.js";
import type { AbortScope } from "@/api/common/cancel/abort-scope.js";
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";
import { AbortError } from "@/internal/infra/abort/create-abort-error.js";
import { AbortScopeFactory } from "@/internal/domain/component/abort/abort-scope-factory.js";
import { ApplicationModelIdCodec } from "@/internal/domain/component/provider/application-model-id.codec.js";
import type { ModelSuggestion } from "@/internal/domain/model/provider/model-suggestion.js";

/** core 文案 translator：与两端 coreT 同参（CORE_CATALOGS + 固定 zh-CN，agent-registry.manager 同款先例）。 */
const coreT = createTranslator(CORE_CATALOGS, "zh-CN") as (message: MessageLike) => string;

/** 模型选择器行（两端形状超集）：desktop 读 savedModelId/label，mobile 另读 subtitle。 */
export interface ModelPickerRow {
    readonly savedModelId: string;
    readonly label: string;
    /** 同名查重命中 = vendorModelId（mobile 现值）；关闭态选中插回行 = `ui.provider.disabled_tag` 文案。 */
    readonly subtitle?: string;
}

/** 当前默认模型的展示信息：无论开关与否都解析 label 带回（rows 里只有启用的）。 */
export interface ModelPickerCurrentDto {
    readonly savedModelId: string;
    readonly label: string;
    readonly enabled: boolean;
}

/** modelPickerRows 返回（spec §二 R19 定死形状）：desktop 读 currentId/currentModel、mobile 读 selectedId。 */
export interface ModelPickerRows {
    readonly rows: readonly ModelPickerRow[];
    readonly currentId?: string;
    /** currentId 对应模型查不到（悬空指针）时省略；enabled=false 即「已关闭」。 */
    readonly currentModel?: ModelPickerCurrentDto;
    readonly selectedId?: string;
}

/** fetch 的取消参数（与 ProviderModelService 端口 ProviderModelFetchCancel 同形；契约本面住服务端口，管理器不引 api/service，结构同形按结构化兼容传递）。 */
interface ProviderModelFetchCancelParams {
    /** 任务级 deadline；缺省不设（只提供手动取消）。 */
    readonly timeoutMs?: number;
    /** true 走 `tryRegister` 独占 claim（模型拉取并发冲突），缺省 `register` 覆盖语义。 */
    readonly exclusive?: boolean;
    /** exclusive claim 失败时返回的业务错误；缺省 `PROVIDER_MODELS_IN_FLIGHT`（detail=登记键）。 */
    readonly conflictError?: AppError;
}

/**
 * R19/§5.3 编排管理器（服务逐方法转调）：依赖构造参数改取值属性（对象装配拍板②）
 * ——providers 管理器按当代条目现造，saved-model 仓储经事务入口 repos 行取件（均无
 * 内存状态，与原 providerBundle 行的每代装配一致）；指针状态经内部行 persistentState 取
 *（行体带 sessionKkv——setCurrentModelId 的 invalidatesPromptTokens 副作用依赖会话 KKV）。
 */
export class ProviderModelManager {
    private get repos() { return CoreContainer.get("repositoryManager"); }
    private get providers(): ProviderManager { return CoreContainer.get("providerManager"); }
    /** 默认模型指针状态——原 state() 现造收进内部行 persistentState（spec §56 点名行名；拍板⑨「管理器不碰连接」：repo 树类不许在管理器里现造）；行缓存一代一份与原每次现造语义一致。 */
    private get persistentState() { return CoreContainer.get("persistentStateRepository"); }
    /** 模型建议仓储（内部行 kkvModelSuggestionRepository，原 provider.manager 的 suggestions() 现造收进行；仓储无内存状态，行缓存一代一份与原每次现造语义一致）。 */
    private get suggestions() { return CoreContainer.get("kkvModelSuggestionRepository"); }
    /** 取消登记表（裁决②收进核心；内部行 providerModelsAbortRegistry）：在途 fetch 登记 / cancelPull 命中同一份，非常驻行与原实例内 memo 的每代语义一致。 */
    private get abortRegistry() { return CoreContainer.get("abortRegistry"); }

    async modelPickerRows(params: { currentId?: string; selectedId?: string }): Promise<Result<ModelPickerRows, AppError>> {
        const listed = await this.providers.list();
        if (!listed.ok) {
            return Result.err(listed.error);
        }
        const providers = listed.value;
        const nameById = new Map(providers.map((provider) => [provider.id, provider.displayName]));
        // 可选列表只含启用模型（模型开关 spec §5.4 desktop 1 / mobile selectableList 同款单点过滤，
        // workspace / session 两 scope 共用）；管理全量走 savedList，不在本成员。
        const allModels: Array<{ id: string; providerId: string; modelName: string; vendorModelId: string }> = [];
        for (const provider of providers) {
            const saved = await this.repos.get(SqliteSavedModelRepository).listByProvider(provider.id);
            if (!saved.ok) {
                return Result.err(saved.error);
            }
            for (const model of saved.value) {
                if (model.enabled) {
                    allModels.push({ id: model.id, providerId: model.providerId, modelName: model.modelName, vendorModelId: model.vendorModelId });
                }
            }
        }
        // 同名计数键（mobile ModelKey.name 语义：NUL 分隔，模型名带 `::` 也不撞键）。
        const nameCounts = new Map<string, number>();
        for (const model of allModels) {
            const key = `${model.providerId}\0${model.modelName}`;
            nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
        }
        const rows: ModelPickerRow[] = allModels.map((model) => {
            const duplicate = (nameCounts.get(`${model.providerId}\0${model.modelName}`) ?? 0) > 1;
            const providerDisplayName = nameById.get(model.providerId) ?? coreT({ key: "ui.provider.unknown_provider" });
            return { savedModelId: model.id, label: SavedModelDisplayName.format(providerDisplayName, model.modelName), subtitle: duplicate ? model.vendorModelId : undefined };
        });
        rows.sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));
        // currentModel 无论开关与否都解析 label 带回；currentId 查不到（悬空指针）→ 不带 currentModel
        // （desktop modelListPicker/resolveModelLabel 口径：不存在时 label 只用于 exists 判定、不上行）。
        let currentModel: ModelPickerCurrentDto | undefined;
        if (params.currentId != null) {
            const saved = await this.repos.get(SqliteSavedModelRepository).findById(params.currentId);
            if (!saved.ok) {
                return Result.err(saved.error);
            }
            if (saved.value != null) {
                const provider = await this.providers.get(saved.value.providerId);
                if (!provider.ok) {
                    return Result.err(provider.error);
                }
                currentModel = { savedModelId: params.currentId, label: SavedModelDisplayName.format(provider.value.displayName, saved.value.modelName), enabled: saved.value.enabled };
            }
        }
        // 关闭态选中显示机制（mobile 裁定 I）：当前选中不在可选列表（被过滤）时查一次实体——
        // 已关闭 → 带状态副标题的行插回（排序后 push，维持「不在 rows 里就不高亮」口径）；
        // 不存在或读口失败 → 不插（mobile 现值：err 静默跳过）。
        if (params.selectedId != null && !rows.some((row) => row.savedModelId === params.selectedId)) {
            const saved = await this.repos.get(SqliteSavedModelRepository).findById(params.selectedId);
            if (saved.ok && saved.value != null) {
                const providerDisplayName = nameById.get(saved.value.providerId) ?? coreT({ key: "ui.provider.unknown_provider" });
                rows.push({ savedModelId: saved.value.id, label: SavedModelDisplayName.format(providerDisplayName, saved.value.modelName), subtitle: coreT({ key: "ui.provider.disabled_tag" }) });
            }
        }
        return Result.ok({ rows, currentId: params.currentId, currentModel, selectedId: params.selectedId });
    }

    async setDefaultModel(params: { savedModelId: string }): Promise<Result<void, AppError>> {
        const saved = await CoreContainer.get("savedModelUuid").assert(params.savedModelId);
        if (!saved.ok) {
            return Result.err(saved.error);
        }
        // 接口层兜底（模型开关 spec §5.3）：已关闭的模型不允许被设为默认——正常 UI 到不了这里。
        // 裁决⑦：校验统一进核心，两端都生效（mobile 设默认路径原缺此校验，有意对齐 desktop）。
        if (!saved.value.enabled) {
            return Result.err(new AppError("PROVIDER_MODEL_UNAVAILABLE", { modelId: saved.value.id, model_label: saved.value.modelName }));
        }
        return this.persistentState.setCurrentModelId(saved.value.id);
    }

    async updateSettings(savedModelId: string, patch: SavedModelSettingsPatch): Promise<Result<SavedModel, AppError>> {
        const asserted = await CoreContainer.get("savedModelUuid").assert(savedModelId);
        if (!asserted.ok) {
            return Result.err(new AppError("PROVIDER_INVALID_SAVED_MODEL_ID", { detail: asserted.error.message, modelId: savedModelId }));
        }
        const existing = asserted.value;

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

        const stored = await this.repos.get(SqliteSavedModelRepository).updateById(updated);
        if (!stored.ok) {
            return Result.err(stored.error);
        }
        return Result.ok(updated);
    }

    // —— 以下成员自 api/service/provider/impl/provider-model.service.ts 原样下沉（服务层
    // 不碰存储守卫：saved-model 仓储 / suggestion 仓储 / 协议适配注册表的触碰归管理器，
    // 服务逐方法转调；方法体逐字保留，仅依赖改取值属性取行）。

    /** 解包 domain 的 Result，保持 service 对 app 的 AppError 契约（五期门⑦走返回值）。UUID 校验经内部行 savedModelUuid（仓储已收进该类取值属性）。 */
    private async requireSavedModel(savedModelId: string): Promise<Result<SavedModel, AppError>> {
        const asserted = await CoreContainer.get("savedModelUuid").assert(savedModelId);
        if (!asserted.ok) {
            return Result.err(new AppError("PROVIDER_INVALID_SAVED_MODEL_ID", { detail: asserted.error.message, modelId: savedModelId }));
        }
        return Result.ok(asserted.value);
    }

    async suggestList(providerId: string): Promise<Result<ModelSuggestion[], AppError>> {
        const got = await this.providers.get(providerId);
        if (!got.ok) {
            return Result.err(got.error);
        }
        const listed = await this.suggestions.listByProvider(providerId);
        if (!listed.ok) {
            return Result.err(listed.error);
        }
        return Result.ok(listed.value);
    }

    async fetch(providerId: string, scope?: AbortScope, cancel?: ProviderModelFetchCancelParams): Promise<Result<void, AppError>> {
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
            if (managed?.checkpoint() != null) {
                throw AbortError.create();
            }
            const got = await this.providers.get(providerId);
            if (!got.ok) {
                return Result.err(got.error);
            }
            const provider = got.value;
            const apiKeyResult = await CoreContainer.get("providerApiKey").resolve(provider);
            if (!apiKeyResult.ok) {
                return Result.err(new AppError("PROVIDER_API_KEY_NOT_SET", { detail: apiKeyResult.error.message, providerId }));
            }
            const apiKey = apiKeyResult.value;
            const adapter = CoreContainer.get("llmProtocolService").forKind(provider.protocol);
            // 缺省 scope = 不可取消（CLI / 旧调用点）；desktop handler 会传入带 deadline 的 scope。
            const result = await adapter.listModels({ baseUrl: provider.baseUrl, apiKey, extraHeaders: provider.headers, scope: effective });

            const seen = new Set<string>();
            for (const m of result.models) {
                const vendorModelId = ApplicationModelIdCodec.normalizeVendorModelId(providerId, m.vendorModelId);
                seen.add(vendorModelId);
                await this.suggestions.upsert({
                    providerId,
                    vendorModelId,
                    displayName: m.displayName ?? null,
                    stale: false,
                    lastSeenAtMs: Date.now(),
                });
            }
            await this.suggestions.markStaleExcept(providerId, seen);
            // 请求后检查点（desktop doFetch 现值同款）。
            // nm-throw: keep — 同上：取消沿 reject 通道上行，不进 Result。
            if (managed?.checkpoint() != null) {
                throw AbortError.create();
            }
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
        if (!got.ok) {
            return Result.err(got.error);
        }
        const normalizedVendorModelId = ApplicationModelIdCodec.normalizeVendorModelId(providerId, vendorModelId);
        const trimmedModelName = modelName?.trim();
        if (trimmedModelName != null && trimmedModelName.length === 0) {
            return Result.err(new AppError("PROVIDER_INVALID_MODEL_NAME", { detail: "modelName must not be empty" }));
        }
        const persistedModelName = trimmedModelName ?? normalizedVendorModelId;
        const now = Date.now();
        const model: SavedModel = {
            id: Random.uuid(),
            providerId,
            vendorModelId: normalizedVendorModelId,
            modelName: persistedModelName,
            settings: CoreContainer.get("defaultSavedModelSettings").of(normalizedVendorModelId),
            enabled: true,
            createdAtMs: now,
            updatedAtMs: now,
        };
        const inserted = await this.repos.get(SqliteSavedModelRepository).insert(model);
        if (!inserted.ok) {
            return Result.err(inserted.error);
        }
        return Result.ok(model);
    }

    async savedList(providerId: string): Promise<Result<SavedModel[], AppError>> {
        const got = await this.providers.get(providerId);
        if (!got.ok) {
            return Result.err(got.error);
        }
        const listed = await this.repos.get(SqliteSavedModelRepository).listByProvider(providerId);
        if (!listed.ok) {
            return Result.err(listed.error);
        }
        return Result.ok(listed.value);
    }

    // nm-style: keep-public — ProviderModelService 端口契约（spec model-enable-toggle §5.2）：
    // 可选列表读口，desktop modelListPicker 与 mobile ModelPickerModal 由后续两端节点接线消费。
    async selectableList(providerId: string): Promise<Result<SavedModel[], AppError>> {
        const listed = await this.savedList(providerId);
        if (!listed.ok) {
            return Result.err(listed.error);
        }
        return Result.ok(listed.value.filter((m) => m.enabled));
    }

    async editSaved(savedModelId: string, modelName?: string): Promise<Result<SavedModel, AppError>> {
        const found = await this.requireSavedModel(savedModelId);
        if (!found.ok) {
            return Result.err(found.error);
        }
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
        const stored = await this.repos.get(SqliteSavedModelRepository).updateById(updated);
        if (!stored.ok) {
            return Result.err(stored.error);
        }
        return Result.ok(updated);
    }

    async deleteSaved(savedModelId: string): Promise<Result<void, AppError>> {
        const found = await this.requireSavedModel(savedModelId);
        if (!found.ok) {
            return Result.err(found.error);
        }
        const deleted = await this.repos.get(SqliteSavedModelRepository).deleteById(savedModelId);
        if (!deleted.ok) {
            return Result.err(deleted.error);
        }
        if (!deleted.value) {
            return Result.err(new AppError("PROVIDER_NOT_FOUND", { detail: `Saved model not found: ${savedModelId}`, modelId: savedModelId }));
        }
        return Result.ok(undefined);
    }

    async setEnabled(savedModelId: string, enabled: boolean): Promise<Result<SavedModel, AppError>> {
        const found = await this.requireSavedModel(savedModelId);
        if (!found.ok) {
            return Result.err(found.error);
        }
        // requireSavedModel / SavedModelUuid.assert 被管理操作共用，不做 enabled 前置校验——
        // 否则关闭的模型连「重新打开」都做不到。执行路径的 enabled 检查在
        // model-request.service 与 agent-runner 前奏。
        const updated: SavedModel = { ...found.value, enabled, updatedAtMs: Date.now() };
        const stored = await this.repos.get(SqliteSavedModelRepository).updateById(updated);
        if (!stored.ok) {
            return Result.err(stored.error);
        }
        return Result.ok(updated);
    }

    async getSavedById(savedModelId: string): Promise<Result<SavedModel | null, AppError>> {
        const saved = await this.repos.get(SqliteSavedModelRepository).findById(savedModelId);
        if (!saved.ok) {
            return Result.err(saved.error);
        }
        return Result.ok(saved.value);
    }

    async getContextWindow(savedModelId: string): Promise<Result<number | null, AppError>> {
        const saved = await this.getSavedById(savedModelId);
        if (!saved.ok) {
            return Result.err(saved.error);
        }
        return Result.ok(saved.value != null ? SavedModelSettings.contextWindowTokens(saved.value.settings) : null);
    }

    // nm-style: keep-public — ProviderModelService 端口方法（provider-model.port 声明）：
    // token counter 模式读口经 SavedModelSettings 解析，compaction 工厂与测试经端口消费。
    async getTokenCounterMode(savedModelId: string): Promise<Result<TokenizerOverride, AppError>> {
        const saved = await this.getSavedById(savedModelId);
        if (!saved.ok) {
            return Result.err(saved.error);
        }
        return Result.ok(saved.value != null ? SavedModelSettings.tokenCounterMode(saved.value.settings) : "auto");
    }

    async resetContextWindowToDefault(savedModelId: string): Promise<Result<SavedModel, AppError>> {
        const found = await this.requireSavedModel(savedModelId);
        if (!found.ok) {
            return Result.err(found.error);
        }
        const existing = found.value;
        const defaults = CoreContainer.get("defaultSavedModelSettings").of(existing.vendorModelId);
        return this.updateSettings(savedModelId, {
            contextWindowTokens: defaults.internal.contextWindowTokens,
        });
    }
}

