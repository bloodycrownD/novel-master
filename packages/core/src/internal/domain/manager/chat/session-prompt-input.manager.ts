/**
 * 提示词输入引擎：只做拼接。入参是 {@link PromptContextManager} 取好的 {@link PromptContext}——
 * 工作区前缀、水合后的消息、生效技能、时间、文件树都是现成的数据，渲染不再碰文件、不会中止。
 * agent-runner 每个 step 与读口入口都经 {@link SessionPromptInputManager.assemble} 调它。
 *
 * @module domain/manager/chat/session-prompt-input
 */

import type { LlmRequestContent } from "@/api/model/llm/index.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { PromptRenderContext } from "@/api/model/prompt/prompt-render-context.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { PromptContext } from "@/internal/domain/manager/chat/prompt-context.manager.js";

/** 一步请求的拼接入参：agent 的提示词布局、取好的上下文、本步在回合里的序号。 */
export interface PromptAssembleParams {
    readonly layout: AgentPromptLayout;
    readonly context: PromptContext;
    /** 本步在回合里的序号，决定 once 类动态块是否渲染；缺省 0。 */
    readonly agentStepIndex?: number;
}

/** 拼接产物。 */
export interface SessionPromptInput {
    readonly layout: AgentPromptLayout;
    readonly renderContext: PromptRenderContext;
    readonly input: LlmRequestContent;
}

export class SessionPromptInputManager extends BaseManager {
    protected readonly row = "sessionPromptInputManager";

    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get promptBuilder() { return this.container.get("promptBuilder"); }

    /** 把上下文按布局渲染成逻辑输入；宏写错沿 `Result.err` 返回。 */
    async assemble(params: PromptAssembleParams): Promise<Result<SessionPromptInput, AppError>> {
        const { layout, context, agentStepIndex } = params;
        const renderContext: PromptRenderContext = {
            workplaceDisplay: context.workplace.workplaceDisplay,
            messages: context.messages,
            // 结构化文件清单（预览侧 workplace 二级卡数据源）。
            workplaceFiles: context.workplace.files,
            // 组装指纹：token 估算读数的记忆缓存靠它免掉重复序列化 / 计数。
            workplaceFingerprint: context.workplace.fingerprint,
            now: context.now,
            filetree: context.filetree,
            skills: context.skills,
        };
        const built = await this.promptBuilder.llmInput(layout, renderContext, { agentStepIndex: agentStepIndex ?? 0 });
        if (!built.ok) {
            return Result.err(built.error);
        }
        return Result.ok({ layout, renderContext, input: built.value });
    }
}
