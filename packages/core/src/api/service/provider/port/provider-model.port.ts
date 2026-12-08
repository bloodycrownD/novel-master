/**
 * Provider model 域对外服务端口契约（原 service/provider/port.ts 拆分落位：
 * 现存 provider / provider-model 两组；model-request / model-retry-policy /
 * model-request-options 已降级进 internal/domain/manager/provider）。
 *
 * @module api/service/provider/port/provider-model.port
 */

import type { AbortScope } from "@/api/model/abort/abort-scope.js";
import type { ModelSuggestion } from "@/internal/domain/model/provider/model-suggestion.js";
import type { SavedModel } from "@/api/model/provider/saved-model.js";
import type { SavedModelSettingsPatch } from "@/api/model/provider/saved-model-settings.js";
import type { SavedModelRepository } from "@/internal/domain/repo/provider/port/saved-model.port.js";
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";

/** 数据类型统一自 model 转出（既有导入路径不变）。 */
export type { ModelRetryPolicy } from "@/internal/domain/model/provider/model-retry-policy.js";

export interface ProviderModelService {
    /** 已知失败走返回值（五期门⑦）：域校验 / NOT_FOUND / 解包失败收 `Result.err`；未知异常仍抛。 */
    suggestList(providerId: string): Promise<Result<ModelSuggestion[], AppError>>;
    /**
     * 拉取模型列表并落库建议。
     *
     * `scope` 透传到 `adapter.listModels` → 网络请求的 signal；缺省视为不可取消
     * （CLI / 旧调用点）。
     */
    fetch(providerId: string, scope?: AbortScope): Promise<Result<void, AppError>>;
    /** 已知失败走返回值（五期门⑦）：模型名非法收 `Result.err`；未知异常仍抛。 */
    save(
        providerId: string,
        vendorModelId: string,
        modelName?: string
    ): Promise<Result<SavedModel, AppError>>;
    /** 管理列表：全量（含已关闭），模型管理页签消费。 */
    savedList(providerId: string): Promise<Result<SavedModel[], AppError>>;
    /** 可选列表：仅启用模型（`savedList` 过滤 `enabled`），模型选择/默认模型/智能体编辑下拉消费。 */
    selectableList(providerId: string): Promise<Result<SavedModel[], AppError>>;
    /** When `modelName` is omitted, existing model name is kept. */
    editSaved(savedModelId: string, modelName?: string): Promise<Result<SavedModel, AppError>>;
    deleteSaved(savedModelId: string): Promise<Result<void, AppError>>;
    /** 启用/关闭开关（管理路径）：关闭的模型也能重新打开——本方法不做 enabled 前置校验。 */
    setEnabled(savedModelId: string, enabled: boolean): Promise<Result<SavedModel, AppError>>;

    updateSettings(
        savedModelId: string,
        patch: SavedModelSettingsPatch
    ): Promise<Result<SavedModel, AppError>>;

    resetContextWindowToDefault(savedModelId: string): Promise<Result<SavedModel, AppError>>;

    getSavedById(savedModelId: string): Promise<Result<SavedModel | null, AppError>>;
    getContextWindow(savedModelId: string): Promise<Result<number | null, AppError>>;
    getTokenCounterMode(savedModelId: string): Promise<Result<TokenizerOverride, AppError>>;
    /** per-model token counter 模式解析（savedModelId 缺省/未知收 "auto"；读口失败沿 Result.err 透传）。 */
    resolveTokenCounterMode(savedModelId: string | null | undefined): Promise<Result<TokenizerOverride, AppError>>;
    /** UUID saved model id 校验（拒 legacy 路径并确保 DB 行存在；错误码 PROVIDER_INVALID_SAVED_MODEL_ID 不变）。 */
    assertSavedModelUuid(savedModelId: string, savedModels: SavedModelRepository): Promise<Result<SavedModel, AppError>>;
}
