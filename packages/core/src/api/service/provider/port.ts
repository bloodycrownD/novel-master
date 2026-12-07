/**
 * Provider 域对外服务端口契约（原 service/provider/port/ 五个文件的合并体：
 * provider / provider-model / model-request / model-retry-policy /
 * model-request-options，声明原样拼接、import 去重，签名与导出面 1:1）。
 *
 * @module api/service/provider/port
 */

import type { AbortScope } from "@/internal/domain/component/abort/abort-scope.js";
import type { ChatMessageData } from "@/internal/domain/model/chat/message.js";
import type { LlmChatResult, LlmStreamEvent, LlmToolDefinition } from "@/internal/domain/model/llm/llm-protocol-types.js";
import type { CreateProviderInput, EditProviderPatch, ProviderListItem } from "@/internal/domain/model/provider/provider-service-types.js";
import type { LlmProvider } from "@/internal/domain/model/provider/provider.js";
import type { ModelRetryPolicy } from "@/internal/domain/model/provider/model-retry-policy.js";
import type { ModelSamplingParams } from "@/internal/domain/model/provider/model-sampling-params.js";
import type { ModelSuggestion } from "@/internal/domain/model/provider/model-suggestion.js";
import type { ModelThinkingParams } from "@/internal/domain/model/provider/model-thinking-params.js";
import type { SavedModel } from "@/internal/domain/model/provider/saved-model.js";
import type { SavedModelSettingsPatch } from "@/internal/domain/model/provider/saved-model-settings.js";
import type { TokenizerOverride } from "@/internal/domain/model/tokenizer/tokenizer-override.js";
import type { AppError } from "@/internal/errors/app-error.js";
import type { Result } from "@/internal/errors/either.js";

/** 数据类型统一自 model 转出（既有导入路径不变）。 */
export type { ModelRetryPolicy } from "@/internal/domain/model/provider/model-retry-policy.js";
/** 数据类型统一自 model 转出（既有导入路径不变）。 */
export type { CreateProviderInput, EditProviderPatch, ProviderListItem } from "@/internal/domain/model/provider/provider-service-types.js";

/**
 * ModelRequestService 请求选项（含 AbortScope 这类 component 类型，落 service port
 * 侧而非 model——拆进 model 会造 model → component 向上违规）。
 */
export interface ModelRequestOptions {
    readonly history?: readonly ChatMessageData[];
    /** Full session messages (including hidden) for Gemini tool_use id → name resolution. */
    readonly toolUseLookupMessages?: readonly ChatMessageData[];
    readonly system?: string;
    readonly tools?: readonly LlmToolDefinition[];
    readonly stream?: boolean;
    readonly onStream?: (event: LlmStreamEvent) => void;
    readonly sampling?: ModelSamplingParams;
    /** 覆盖已保存模型的思考参数。 */
    readonly thinking?: ModelThinkingParams;
    /** 取消作用域（必填）：传输层断流与重试退避都由它驱动。 */
    readonly scope: AbortScope;
}

/** Sends chat requests via protocol adapters. */
export interface ModelRequestService {
    /**
     * 已知失败走返回值（五期门⑦）：预检失败（模型未保存 / 服务商不存在 / API key
     * 未设 / retry policy 读取失败）收 `Result.err`；传输层错误与取消仍抛
     * （llm-protocol ProviderError 协议：retry 按 catch + code 分派）。
     */
    request(
        savedModelId: string,
        userContent: string,
        options?: ModelRequestOptions
    ): Promise<Result<LlmChatResult, AppError>>;
}

export interface ModelRetryPolicyService {
    /**
     * Returns current retry policy, or null when unset (caller uses defaults);
     * 读失败走 `Result.err(AppError)`，存量坏值按既有口径视为未设置（null）。
     */
    getPolicy(): Promise<Result<ModelRetryPolicy | null, AppError>>;

    /**
     * Persists retry policy. Validation lives in the service impl:
     * 校验失败走 `Result.err(AppError)`；未知异常仍走 throw。
     */
    setPolicy(policy: ModelRetryPolicy): Promise<Result<void, AppError>>;

    /**
     * Clears persisted policy (falls back to defaults); `KKV_NOT_FOUND` 幂等归一为成功。
     */
    clearPolicy(): Promise<Result<void, AppError>>;
}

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
    create(providerId: string, vendorModelId: string): Promise<Result<SavedModel, AppError>>;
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
}

export interface ProviderService {
    /** 已知失败走返回值（六期门⑦）：storage 失败收 `Result.err`；未知异常仍抛。 */
    list(): Promise<Result<ProviderListItem[], AppError>>;
    /** 已知失败走返回值（五期门⑦）：NOT_FOUND 收 `Result.err`；未知异常仍抛。 */
    get(id: string): Promise<Result<LlmProvider, AppError>>;
    /** 已知失败走返回值（四期门⑦）：域校验 / 跨资源写失败收 `Result.err`；未知异常仍抛。 */
    create(input: CreateProviderInput): Promise<Result<LlmProvider, AppError>>;
    /** 已知失败走返回值（四期门⑦）。 */
    edit(id: string, patch: EditProviderPatch): Promise<Result<LlmProvider, AppError>>;
    /** 已知失败走返回值（四期门⑦）。 */
    delete(id: string): Promise<Result<void, AppError>>;
}
