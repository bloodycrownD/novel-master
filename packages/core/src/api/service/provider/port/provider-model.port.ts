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
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { ModelPickerRows } from "@/internal/domain/manager/provider/provider-model.manager.js";

/** 数据类型统一自 model 转出（既有导入路径不变）。 */
export type { ModelRetryPolicy } from "@/internal/domain/model/provider/model-retry-policy.js";
/** R19 选择器行类型随端口转出（真源在 manager 侧，消费方经 `@novel-master/core/service/provider` 取用）。 */
export type { ModelPickerRow, ModelPickerRows, ModelPickerCurrentDto } from "@/internal/domain/manager/provider/provider-model.manager.js";

/**
 * fetch 的取消策略参数（service-rules §二取消策略参数定案）：桌面 handler 现有差异语义
 * （deadline、独占 claim、冲突错误）用数据承载、不经回调；缺省 = 覆盖式登记、无 deadline。
 */
export interface ProviderModelFetchCancel {
    /** 任务级 deadline；缺省不设（只提供手动取消）。 */
    readonly timeoutMs?: number;
    /** true 走 `tryRegister` 独占 claim（模型拉取并发冲突），缺省 `register` 覆盖语义。 */
    readonly exclusive?: boolean;
    /** exclusive claim 失败时返回的业务错误；缺省 `PROVIDER_MODELS_IN_FLIGHT`（detail=登记键）。 */
    readonly conflictError?: AppError;
}

export interface ProviderModelService {
    /** 已知失败走返回值（五期门⑦）：域校验 / NOT_FOUND / 解包失败收 `Result.err`；未知异常仍抛。 */
    suggestList(providerId: string): Promise<Result<ModelSuggestion[], AppError>>;
    /**
     * 拉取模型列表并落库建议。
     *
     * `scope` 透传到 `adapter.listModels` → 网络请求的 signal；缺省视为不可取消
     * （CLI / 旧调用点）。`cancel`（仅在 `scope` 缺省时生效）= 核心自建 scope 并按
     * `ABORT_KEY.providerModels(providerId)` 登记 / finally 反注册（service-rules §二
     * 取消定案：登记表收进核心，两端 runtime 不再持有）；请求前后检查点命中抛
     * `AbortError`——取消是控制流不是业务失败，不进 Result。两者同传时 `scope` 优先。
     */
    fetch(providerId: string, scope?: AbortScope, cancel?: ProviderModelFetchCancel): Promise<Result<void, AppError>>;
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
    assertSavedModelUuid(savedModelId: string): Promise<Result<SavedModel, AppError>>;
    /**
     * 模型选择器行（service-rules §二 R19，两端三处镜像合并后的一份）：全服务商可选模型
     * 行（duplicate 查重 subtitle=vendorModelId、label 按 zh-CN 排序）；传 currentId 时
     * 解析 currentModel（悬空指针省略）、传 selectedId 时关闭态选中行插回。
     * 返回形状是两端口形状的超集：desktop 读 currentId/currentModel、mobile 读 selectedId。
     */
    modelPickerRows(params: { currentId?: string; selectedId?: string }): Promise<Result<ModelPickerRows, AppError>>;
    /**
     * 设置默认模型：UUID 校验 + 「已关闭的模型不允许设为默认」（错误键 PROVIDER_MODEL_UNAVAILABLE，
     * 裁决⑦统一进核心、两端都生效）+ 当前模型指针写入（含 prompt 占用失效副作用）。
     */
    setDefaultModel(params: { savedModelId: string }): Promise<Result<void, AppError>>;
    /** 取消在途模型拉取（kind `models`）：该 provider 无在途拉取时静默 no-op（注册表语义）。 */
    cancelPull(providerId: string): void;
}
