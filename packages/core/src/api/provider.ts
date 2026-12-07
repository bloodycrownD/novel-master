/**
 * LLM Provider 与模型配置的公开入口（CRUD、采样参数、协议推断）。
 *
 * tokenizer 驱动注册请使用 `@novel-master/core/nmtp`；
 * token 计数/编码符号走 `@novel-master/core/tokenizer`，协议层符号
 * （adapter、registry、SSE transport、isAbortLikeError）走
 * `@novel-master/core/llm-protocol`；
 * feature flags 请使用 `@novel-master/core/feature-flags`。
 *
 * @module api/provider
 */

export { SavedModelUuid } from "../internal/domain/manager/provider/assert-saved-model-uuid.manager.js";
export { SavedModelDisplayName } from "../internal/domain/model/provider/format-saved-model-display-name.js";
export type { LlmProvider } from "../internal/domain/model/provider/provider.js";
export type {
    ModelSamplingParams,
} from "../internal/domain/model/provider/model-sampling-params.js";
export {
    ProtocolSamplingDefaults,
    OPENAI_SAMPLING_DEFAULTS,
    ANTHROPIC_SAMPLING_DEFAULTS,
    GEMINI_SAMPLING_DEFAULTS,
} from "../internal/domain/model/provider/protocol-sampling-defaults.js";
export { SavedModel } from "../internal/domain/model/provider/saved-model.js";
export type {
    ThinkingLevel,
    SavedModelSettingsPatch,
} from "../internal/domain/model/provider/saved-model-settings.js";
export { SavedModelSettings } from "../internal/domain/model/provider/saved-model-settings.js";
export {
    THINKING_LEVEL_SELECT_OPTIONS,
} from "../internal/domain/model/provider/thinking-level-options.js";
export {
    TOKEN_COUNTER_MODE_SELECT_OPTIONS,
} from "../internal/domain/model/provider/token-counter-mode-options.js";
export { TokenCounterMode } from "./service/provider/impl/resolve-token-counter-mode-for-model.service.js";
export { ProviderServiceFactory } from "../internal/bootstrap/provider/provider-service-factory.js";
export type { ProviderServiceBundle } from "../internal/bootstrap/provider/provider-service-factory.js";
export type {
    ProviderService,
    ProviderListItem,
    EditProviderPatch,
    CreateProviderInput,
} from "./service/provider/port.js";
export type { ProviderModelService } from "./service/provider/port.js";
export type {
    ModelRequestService,
} from "./service/provider/port.js";
