/**
 * 提示词输入的组装产物：提示词布局、渲染上下文、最终逻辑输入与能直接执行的本轮工具实体。
 * 预览、占用读数、用量详情读前三样；agent-runner 每步读全部。
 *
 * @module api/model/chat/session-prompt-input-bundle
 */

import type { LlmRequestContent } from "@/api/model/llm/index.js";
import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { PromptRenderContext } from "@/api/model/prompt/prompt-render-context.js";
import type { TurnTool } from "@/internal/domain/model/tool/tool.js";

export interface SessionPromptInputBundle {
    readonly layout: AgentPromptLayout;
    /** 渲染上下文：workplace 展示文本、水合后的可见消息、结构化文件清单与组装指纹。 */
    readonly renderContext: PromptRenderContext;
    /** 发给模型的逻辑输入（system + messages + tools）。 */
    readonly input: LlmRequestContent;
    /** 本轮工具实体：模型看到的声明与绑好会话的执行体（只读方读前三样，不碰它）。 */
    readonly tools: readonly TurnTool[];
}
