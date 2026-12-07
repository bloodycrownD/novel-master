/**
 * Prompt 组装、校验与 LLM 导出相关的公开入口。
 *
 * @module public/prompt
 */

export {
    AgentPromptLayout,
    DEFAULT_SKILLS_INDEX_PREFIX,
    DEFAULT_WORKPLACE_ASSISTANT_TEXT,
} from "../internal/domain/model/prompt/agent-prompt-layout.js";
export type {
    PersistPromptBlock,
    DynamicPromptBlock,
    PersistTextPromptBlock,
} from "../internal/domain/model/prompt/agent-prompt-layout.js";
export {
    MessageBodyText,
} from "../internal/domain/component/chat/content/message-body-text.js";
export { AgentPromptLayoutValidate } from "../internal/domain/model/prompt/validate-agent-prompt-layout.js";
export { ThinkingContext } from "../internal/domain/manager/prompt/apply-thinking-context-for-llm.manager.js";
export { PreviewThinkingContext } from "./service/prompt/impl/resolve-preview-thinking-context.service.js";
export {
    ALLOWED_DYNAMIC_ROOT_MACROS,
} from "../internal/domain/model/prompt/validate-dynamic-macros.js";
export { PromptBuilder } from "../internal/domain/manager/prompt/render-prompt.manager.js";
export type {
    PromptPreviewTurn,
    PromptTextCardData,
    PromptToolGroupCardData,
    PromptWorkplaceCardData,
    PromptWorkplaceFileCardData,
} from "../internal/domain/manager/prompt/render-prompt.manager.js";
export { PromptPreviewTurns } from "../internal/domain/component/prompt/prompt-preview-turns.js";
export type {
    PromptRenderContext,
    PromptSkillIndexEntry,
    PromptLlmInput,
} from "../internal/domain/model/prompt/prompt-render-context.js";
