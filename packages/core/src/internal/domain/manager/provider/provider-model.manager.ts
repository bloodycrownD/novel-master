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

import { CoreInternal } from "@/api/registry/core-internal.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { createTranslator, type MessageLike } from "@/api/common/i18n.js";
import { CORE_CATALOGS } from "@/api/common/i18n/generated-catalog.js";
import { SavedModelDisplayName } from "@/api/model/provider/format-saved-model-display-name.js";
import type { SavedModel } from "@/api/model/provider/saved-model.js";
import { SavedModelSettings, type SavedModelSettingsPatch } from "@/api/model/provider/saved-model-settings.js";
import { SavedModelSettingsJson } from "@/internal/domain/model/provider/saved-model-settings-from-json.js";
import { TokenCounterModePref } from "@/internal/domain/model/tokenizer/read-token-counter-mode-pref.js";
import { ProviderManager } from "@/internal/domain/manager/provider/provider.manager.js";
import { SqliteSavedModelRepository } from "@/internal/domain/repo/provider/impl/sqlite-saved-model.repository.js";
import { DefaultPersistentState } from "@/internal/domain/repo/persistent-state/impl/persistent-state.repository.js";
import type { PersistentState } from "@/internal/domain/repo/persistent-state/port/persistent-state.port.js";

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

/**
 * R19/§5.3 编排管理器（服务逐方法转调）：依赖构造参数改取值属性（对象装配拍板②）
 * ——providers 管理器按当代条目现造，saved-model 仓储经事务入口 repos 行取件（均无
 * 内存状态，与原 providerBundle 行的每代装配一致）；state 带 sessionKkv（setCurrentModelId 的
 * invalidatesPromptTokens 副作用依赖会话 KKV），装配式与 PersistentStateFactory 同款。
 */
export class ProviderModelManager {
    private get repos() { return CoreInternal.get("repos"); }
    private get sessionKkv() { return CoreInternal.get("sessionKkv"); }
    private get providers(): ProviderManager { return CoreInternal.get("providerManager"); }
    /** 默认模型指针状态（带 kkv / sessionKkv 依赖现造的仓储实现，每次现造照旧在方法里 new——DefaultPersistentState 是 repo 仓储类，带数据参数不进行表）。 */
    private state(): PersistentState { return new DefaultPersistentState(CoreInternal.get("kkv"), this.sessionKkv); }

    async modelPickerRows(params: { currentId?: string; selectedId?: string }): Promise<Result<ModelPickerRows, AppError>> {
        const listed = await this.providers.list();
        if (!listed.ok) return Result.err(listed.error);
        const providers = listed.value;
        const nameById = new Map(providers.map((provider) => [provider.id, provider.displayName]));
        // 可选列表只含启用模型（模型开关 spec §5.4 desktop 1 / mobile selectableList 同款单点过滤，
        // workspace / session 两 scope 共用）；管理全量走 savedList，不在本成员。
        const allModels: Array<{ id: string; providerId: string; modelName: string; vendorModelId: string }> = [];
        for (const provider of providers) {
            const saved = await this.repos.get(SqliteSavedModelRepository).listByProvider(provider.id);
            if (!saved.ok) return Result.err(saved.error);
            for (const model of saved.value) {
                if (model.enabled) allModels.push({ id: model.id, providerId: model.providerId, modelName: model.modelName, vendorModelId: model.vendorModelId });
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
            if (!saved.ok) return Result.err(saved.error);
            if (saved.value != null) {
                const provider = await this.providers.get(saved.value.providerId);
                if (!provider.ok) return Result.err(provider.error);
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
        const saved = await CoreInternal.get("savedModelUuid").assert(params.savedModelId);
        if (!saved.ok) return Result.err(saved.error);
        // 接口层兜底（模型开关 spec §5.3）：已关闭的模型不允许被设为默认——正常 UI 到不了这里。
        // 裁决⑦：校验统一进核心，两端都生效（mobile 设默认路径原缺此校验，有意对齐 desktop）。
        if (!saved.value.enabled) {
            return Result.err(new AppError("PROVIDER_MODEL_UNAVAILABLE", { modelId: saved.value.id, model_label: saved.value.modelName }));
        }
        return this.state().setCurrentModelId(saved.value.id);
    }

    async updateSettings(savedModelId: string, patch: SavedModelSettingsPatch): Promise<Result<SavedModel, AppError>> {
        const asserted = await CoreInternal.get("savedModelUuid").assert(savedModelId);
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

        await this.repos.get(SqliteSavedModelRepository).updateById(updated);
        return Result.ok(updated);
    }
}