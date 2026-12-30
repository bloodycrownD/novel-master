/**
 * 提示词输入的组装产物：agent 定义、提示词布局、渲染上下文与最终逻辑输入。
 * 预览与 token 读口经公开服务签名 `PromptService.buildSessionPromptInput` 拿到它。
 *
 * @module api/model/chat/session-prompt-input-bundle
 */

import type { LlmRequestContent } from "@/api/model/llm/index.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { PromptRenderContext } from "@/api/model/prompt/prompt-render-context.js";

export interface SessionPromptInputBundle {
    readonly definition: AgentDefinition;
    readonly layout: AgentPromptLayout;
    /** 渲染上下文：workplace 展示文本、水合后的可见消息、结构化文件清单与组装指纹。 */
    readonly renderContext: PromptRenderContext;
    /** 发给模型的逻辑输入（system + messages）。 */
    readonly input: LlmRequestContent;
}
