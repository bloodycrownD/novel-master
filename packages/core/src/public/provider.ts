/**
 * LLM Provider 与模型配置的公开入口（CRUD、采样参数、协议推断）。
 *
 * tokenizer 驱动注册请使用 `@novel-master/core/nmtp`；
 * token 计数/编码符号走 `@novel-master/core/tokenizer`，协议层符号
 * （adapter、registry、SSE transport、isAbortLikeError）走
 * `@novel-master/core/llm-protocol`；
 * feature flags 请使用 `@novel-master/core/feature-flags`。
 *
 * @module public/provider
 */

export { ApplicationModelId } from "../domain/component/provider/application-model-id.js";
export { SavedModelUuid } from "../domain/manager/provider/assert-saved-model-uuid.manager.js";
export { SavedModelDisplayName } from "../domain/model/provider/format-saved-model-display-name.js";
export { LlmProtocol } from "../domain/manager/provider/infer-llm-protocol-from-model-id.manager.js";
export type { LlmProvider } from "../domain/model/provider/provider.js";
export { ProviderModel } from "../domain/model/provider/provider.js";
export type {
    ModelSamplingParams,
    OpenAiSamplingParams,
    AnthropicSamplingParams,
    GeminiSamplingParams,
} from "../domain/model/provider/model-sampling-params.js";
export {
    ProtocolSamplingDefaults,
    OPENAI_SAMPLING_DEFAULTS,
    ANTHROPIC_SAMPLING_DEFAULTS,
    GEMINI_SAMPLING_DEFAULTS,
} from "../domain/model/provider/protocol-sampling-defaults.js";
export { SavedModel } from "../domain/model/provider/saved-model.js";
export type {
    SavedModelSamplingSettings,
    ThinkingLevel,
    SavedModelSettingsPatch,
} from "../domain/model/provider/saved-model-settings.js";
export { SavedModelSettings } from "../domain/model/provider/saved-model-settings.js";
export {
    THINKING_LEVEL_SELECT_OPTIONS,
} from "../domain/model/provider/thinking-level-options.js";
export type {
    ModelThinkingParams,
    AnthropicThinkingParams,
    OpenAiThinkingParams,
    GeminiThinkingParams,
    GeminiThinkingConfig,
} from "../domain/model/provider/model-thinking-params.js";
export { ThinkingWire } from "../domain/model/provider/resolve-thinking-wire.js";
export { ThinkingLevelPresets } from "../domain/model/provider/thinking-level-presets.js";
export { DefaultSavedModelSettings } from "../domain/manager/provider/default-saved-model-settings.manager.js";
export { SavedModelSettingsJson } from "../domain/model/provider/saved-model-settings-from-json.js";
export {
    TOKEN_COUNTER_MODE_SELECT_OPTIONS,
} from "../domain/model/provider/token-counter-mode-options.js";
export { TokenCounterMode } from "../service/provider/impl/resolve-token-counter-mode-for-model.service.js";
export type {
    ModelRetryPolicy,
    ModelRetryPolicyService,
} from "../service/provider/port/model-retry-policy.port.js";
export { ProviderServiceFactory } from "../bootstrap/provider/provider-service-factory.js";
export type { ProviderServiceBundle } from "../bootstrap/provider/provider-service-factory.js";
export type {
    ProviderService,
    ProviderListItem,
    CreateProviderInput,
    EditProviderPatch,
} from "../service/provider/port/provider.port.js";
export type { ProviderModelService } from "../service/provider/port/provider-model.port.js";
export type {
    ModelRequestService,
    ModelRequestOptions,
} from "../service/provider/port/model-request.port.js";
export { SerializationZodToJsonSchema } from "@/common/serialization/zod-to-json-schema.js";
