/**
 * prompt 域数据契约出口（`@novel-master/core/model/prompt`）：提示词块类型、
 * 预览卡片数据、渲染上下文、布局构造器与动态宏白名单（layer-exports-plan
 * §3.2 prompt 行 mdl 段）。组装 / 校验等带规则零件走
 * `@novel-master/core/service/prompt`。
 *
 * @module api/model/prompt
 */

export { AgentPromptLayout, DEFAULT_SKILLS_INDEX_PREFIX, DEFAULT_WORKPLACE_ASSISTANT_TEXT } from "./agent-prompt-layout.js";
export type { PersistPromptBlock, DynamicPromptBlock, PersistTextPromptBlock } from "./agent-prompt-layout.js";
export { ALLOWED_DYNAMIC_ROOT_MACROS } from "./allowed-dynamic-root-macros.js";
export type { PromptPreviewTurn, PromptTextCardData, PromptToolGroupCardData, PromptWorkplaceCardData, PromptWorkplaceFileCardData } from "./prompt-preview.js";
export type { PromptRenderContext, PromptSkillIndexEntry, PromptLlmInput } from "./prompt-render-context.js";
