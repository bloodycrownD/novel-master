/**
 * Prompt 组装、校验与 LLM 导出相关的公开入口。
 *
 * @module public/prompt
 */

export {
    AgentPromptLayout,
    DEFAULT_SKILLS_INDEX_PREFIX,
    DEFAULT_WORKPLACE_ASSISTANT_TEXT,
    WORKPLACE_TRUE_COMPAT_ASSISTANT_TEXT,
} from "../domain/model/prompt/agent-prompt-layout.js";
export type {
    PersistPromptBlock,
    DynamicPromptBlock,
    PersistTextPromptBlock,
} from "../domain/model/prompt/agent-prompt-layout.js";
export {
    MessageBodyText,
} from "../domain/component/chat/content/message-body-text.js";
export { AgentPromptLayoutValidate } from "../domain/model/prompt/validate-agent-prompt-layout.js";
export { AgentPromptLayoutNormalize } from "../domain/model/prompt/normalize-agent-prompt-layout.js";
export { LlmExport } from "../domain/manager/prompt/normalize-for-llm-export.manager.js";
export type { LlmExportZones } from "../domain/manager/prompt/normalize-for-llm-export.manager.js";
export { ThinkingContext } from "../domain/manager/prompt/apply-thinking-context-for-llm.manager.js";
export type { ThinkingContextOptions } from "../domain/manager/prompt/apply-thinking-context-for-llm.manager.js";
export { PreviewThinkingContext } from "../service/prompt/impl/resolve-preview-thinking-context.service.js";
export type { ResolvePreviewThinkingContextInput } from "../service/prompt/impl/resolve-preview-thinking-context.service.js";
export {
    ALLOWED_DYNAMIC_ROOT_MACROS,
    DynamicMacros,
} from "../domain/model/prompt/validate-dynamic-macros.js";
export { DynamicMacrosExpansion } from "../domain/manager/prompt/expand-dynamic-macros.manager.js";
export { PromptBuilder } from "../domain/manager/prompt/render-prompt.manager.js";
export type {
    PromptAssemblyOptions,
    PromptPreviewTurn,
    PromptTextCardData,
    PromptToolGroupCardData,
    PromptTurnCardData,
    PromptWorkplaceCardData,
    PromptWorkplaceFileCardData,
} from "../domain/manager/prompt/render-prompt.manager.js";
export { PromptPreviewTurns } from "../domain/component/prompt/prompt-preview-turns.js";
export type {
    PromptRenderContext,
    PromptSkillIndexEntry,
    PromptLlmInput,
} from "../domain/model/prompt/prompt-render-context.js";
