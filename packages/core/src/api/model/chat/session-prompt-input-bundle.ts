/**
 * 会话提示词输入组装的产物（real prompt / token count 共用；R7 公开类型层）。
 *
 * 组装本体 `SessionPromptInputManager.build` 在
 * `internal/domain/manager/chat/session-prompt-input.manager`（管理器层）；
 * 本文件只承载产物形状——它出现在公开服务签名
 * `PromptService.buildSessionPromptInput` 的返回类型上，类型家按数据类型层
 * 归位（rules §三 公开面第二样）。
 *
 * @module api/model/chat/session-prompt-input-bundle
 */

import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { PromptLlmInput, PromptRenderContext } from "@/api/model/prompt/prompt-render-context.js";

/** 会话提示词输入组装的产物（real prompt / token count 共用）。 */
export interface SessionPromptInputBundle {
    readonly definition: AgentDefinition;
    readonly layout: AgentPromptLayout;
    readonly ctx: PromptRenderContext;
    readonly input: PromptLlmInput;
}
