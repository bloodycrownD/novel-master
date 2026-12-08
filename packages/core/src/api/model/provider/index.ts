/**
 * provider 域数据契约出口（`@novel-master/core/model/provider`）：服务商与
 * 模型配置的类型、schema、采样默认值与选项表（layer-exports-plan §3.2
 * provider 行 mdl 段）。服务端口走 `@novel-master/core/service/provider`。
 *
 * @module api/model/provider
 */

export type { LlmProvider } from "@/internal/domain/model/provider/provider.js";
export type { ModelSamplingParams } from "@/internal/domain/model/provider/model-sampling-params.js";
export { ProtocolSamplingDefaults, OPENAI_SAMPLING_DEFAULTS, ANTHROPIC_SAMPLING_DEFAULTS, GEMINI_SAMPLING_DEFAULTS } from "@/internal/domain/model/provider/protocol-sampling-defaults.js";
export { SavedModelIdFormat } from "@/internal/domain/model/provider/saved-model-id-format.js";
export { SavedModel } from "@/internal/domain/model/provider/saved-model.js";
export type { ThinkingLevel, SavedModelSettingsPatch } from "@/internal/domain/model/provider/saved-model-settings.js";
export { SavedModelSettings } from "@/internal/domain/model/provider/saved-model-settings.js";
export { SavedModelDisplayName } from "@/internal/domain/model/provider/format-saved-model-display-name.js";
export { THINKING_LEVEL_SELECT_OPTIONS } from "@/internal/domain/model/provider/thinking-level-options.js";
export { TOKEN_COUNTER_MODE_SELECT_OPTIONS } from "@/internal/domain/model/provider/token-counter-mode-options.js";
