/**
 * Provider model suggestions and saved models。
 *
 * 对象装配（拍板②③）：依赖构造参数随登记表 providerModels 行体
 * `() => new DefaultProviderModelService()` 撤下——编排与存储触碰（saved-model
 * 仓储 / suggestion 仓储 / 协议适配注册表 / 取消登记表的消费）收进管理器
 * （内部行 providerModelManager；服务层不碰存储守卫：api/service 零仓储触碰），
 * 服务逐方法转调；UUID 校验经内部行 savedModelUuid 在管理器内取。
 *
 * @module domain/manager/provider/provider-model.service
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import { ABORT_KEY } from "@/api/model/abort/abort-key.js";
import type { AbortScope } from "@/api/common/cancel/abort-scope.js";
import type { ModelSuggestion } from "@/internal/domain/model/provider/model-suggestion.js";
import type { SavedModel } from "@/api/model/provider/saved-model.js";
import type { SavedModelSettingsPatch } from "@/api/model/provider/saved-model-settings.js";
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { ModelPickerRows } from "@/internal/domain/manager/provider/provider-model.manager.js";
import type { ProviderModelFetchCancel, ProviderModelService } from "../port/provider-model.port.js";

/**
 * Model suggestion and saved-model service（登记表 `providerModels` 行体）：
 * 编排与存储消费住 ProviderModelManager（api/service 零仓储触碰），本类按端口面
 * 逐方法转调。
 */
export class DefaultProviderModelService implements ProviderModelService {
    /** R19/§5.3 编排与存储管理器（内部行 providerModelManager，无参行体）。 */
    private get providerModelManager() { return CoreContainer.get("providerModelManager"); }

    /** 取消登记表（裁决②收进核心；内部行 providerModelsAbortRegistry）：cancelPull 命中与 fetch 登记的同一份。 */
    private get abortRegistry() { return CoreContainer.get("providerModelsAbortRegistry"); }

    async suggestList(providerId: string): Promise<Result<ModelSuggestion[], AppError>> {
        return this.providerModelManager.suggestList(providerId);
    }

    async fetch(providerId: string, scope?: AbortScope, cancel?: ProviderModelFetchCancel): Promise<Result<void, AppError>> {
        return this.providerModelManager.fetch(providerId, scope, cancel);
    }

    async save(providerId: string, vendorModelId: string, modelName?: string): Promise<Result<SavedModel, AppError>> {
        return this.providerModelManager.save(providerId, vendorModelId, modelName);
    }

    async savedList(providerId: string): Promise<Result<SavedModel[], AppError>> {
        return this.providerModelManager.savedList(providerId);
    }

    /** nm-style: keep-public — ProviderModelService 端口契约（spec model-enable-toggle §5.2）：
     * 可选列表读口，desktop modelListPicker 与 mobile ModelPickerModal 由后续两端节点接线消费。 */
    async selectableList(providerId: string): Promise<Result<SavedModel[], AppError>> {
        return this.providerModelManager.selectableList(providerId);
    }

    async editSaved(savedModelId: string, modelName?: string): Promise<Result<SavedModel, AppError>> {
        return this.providerModelManager.editSaved(savedModelId, modelName);
    }

    async deleteSaved(savedModelId: string): Promise<Result<void, AppError>> {
        return this.providerModelManager.deleteSaved(savedModelId);
    }

    async setEnabled(savedModelId: string, enabled: boolean): Promise<Result<SavedModel, AppError>> {
        return this.providerModelManager.setEnabled(savedModelId, enabled);
    }

    async updateSettings(savedModelId: string, patch: SavedModelSettingsPatch): Promise<Result<SavedModel, AppError>> {
        // §5.3：校验与合并编排住管理器，服务逐方法转调（contextWindowTokens 正整数、
        // tokenCounterMode 合法键、persistable 断言三段不变）。
        return this.providerModelManager.updateSettings(savedModelId, patch);
    }

    async resetContextWindowToDefault(savedModelId: string): Promise<Result<SavedModel, AppError>> {
        return this.providerModelManager.resetContextWindowToDefault(savedModelId);
    }

    async getSavedById(savedModelId: string): Promise<Result<SavedModel | null, AppError>> {
        return this.providerModelManager.getSavedById(savedModelId);
    }

    async getContextWindow(savedModelId: string): Promise<Result<number | null, AppError>> {
        return this.providerModelManager.getContextWindow(savedModelId);
    }

    // nm-style: keep-public — ProviderModelService 端口方法（provider-model.port 声明）：
    // token counter 模式读口经 SavedModelSettings 解析，compaction 工厂与测试经端口消费。
    async getTokenCounterMode(savedModelId: string): Promise<Result<TokenizerOverride, AppError>> {
        return this.providerModelManager.getTokenCounterMode(savedModelId);
    }

    async assertSavedModelUuid(savedModelId: string): Promise<Result<SavedModel, AppError>> {
        return CoreContainer.get("savedModelUuid").assert(savedModelId);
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
