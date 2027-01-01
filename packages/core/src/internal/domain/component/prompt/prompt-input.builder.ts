/**
 * 提示词输入拼装：把外部给的取值函数按需调用，按 agent 的提示词布局渲染成一步请求的模型输入
 * （system + messages + tools）。取值怎么算、算完记不记，都在取值函数的实现那边；这里只管用和拼。
 * 布局没用到 `$filetree` 就不调 `getFiletree`。
 *
 * @module domain/component/prompt/prompt-input-builder
 */

import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { LlmRequestContent, LlmToolDefinition } from "@/api/model/llm/index.js";
import type { NovelMasterChatMessage } from "@/api/model/message/message.js";
import type { PromptRenderContext } from "@/api/model/prompt/prompt-render-context.js";
import type { TurnTool } from "@/internal/domain/model/tool/tool.js";
import type { Interrupt, Outcome } from "@/api/common/errors/outcome.js";
import { Cancelled, Completed } from "@/api/common/errors/outcome.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";

/** 常驻工作区前缀的组装结果里拼装要用的三样（展示文本、结构化文件清单、指纹）；取值函数交整个组装结果即可。 */
export type PromptWorkplace = { readonly workplaceDisplay: string; readonly files: NonNullable<PromptRenderContext["workplaceFiles"]>; readonly fingerprint: string };

/** 一步请求的取值函数：实现由外部提供（run 侧绑定回合，读口现取）。 */
export interface PromptInputSource {
    readonly getNow: () => Date;
    readonly getWorkplace: () => InFlightRequest<Result<PromptWorkplace, AppError>>;
    /** 水合后的可见消息（附件与技能全文已回填）。 */
    readonly getMessages: () => InFlightRequest<Result<readonly NovelMasterChatMessage[], AppError>>;
    readonly getTools: () => readonly TurnTool[];
    readonly getFiletree: () => InFlightRequest<Result<string, AppError>>;
}

export interface PromptInputBuildParams {
    readonly layout: AgentPromptLayout;
    readonly source: PromptInputSource;
    /** 布局 → 逻辑输入（system + messages）的渲染器。 */
    readonly render: (layout: AgentPromptLayout, renderContext: PromptRenderContext, options: { readonly agentStepIndex: number }) => Promise<Result<LlmRequestContent, AppError>>;
    /** 本步在回合里的序号，决定 once 类动态块是否渲染。 */
    readonly agentStepIndex: number;
}

/** 拼装产物：渲染上下文（预览卡片与用量缓存用）与最终的模型输入。 */
export interface SessionPromptInput {
    readonly renderContext: PromptRenderContext;
    readonly input: LlmRequestContent;
}

export const PromptInputBuilder = {
    /** 附加信息或任一动态块里写了 `$filetree` 才需要文件树。 */
    usesFiletree(layout: AgentPromptLayout): boolean {
        return [layout.customAttach ?? "", ...layout.dynamic.map((block) => block.content)].join("\n").includes("$filetree");
    },

    /**
     * 拼一步请求的模型输入。同步交出在途请求：已知失败是 `Result.err`；调用方 `abort()` 把本侧置为已停、
     * 按下正握着的取值请求，本侧走到检查点时结果落中断分支。
     */
    build(params: PromptInputBuildParams): InFlightRequest<Result<SessionPromptInput, AppError>> {
        let stopped = false;
        let inner: InFlightRequest<unknown> | null = null;
        const { layout, source, render, agentStepIndex } = params;
        // 握住并等一个取值请求落定：本侧已停就立刻按下它；它落定前本侧被停，就按下它。
        // 完成分支拆出 Result，失败分支转成 Result.err，取消 / 替换分支原样交还；
        // 取值函数自己停不下来、按停后仍交回了结果的，这里也不放行——本侧已停就交还中断。
        const settle = async <T>(request: InFlightRequest<Result<T, AppError>>): Promise<Result<T, AppError> | Interrupt> => {
            if (stopped) {
                request.abort();
            } else {
                inner = request;
                const release = () => { if (inner === request) inner = null; };
                request.result.then(release, release);
            }
            const outcome = await request.result;
            if (stopped) {
                return new Cancelled("user-stop");
            }
            if (outcome.kind === "completed") {
                return outcome.value;
            }
            if (outcome.kind === "failed") {
                return Result.err(outcome.error);
            }
            return outcome;
        };
        return {
            // 先交句柄再起工：调用方拿到句柄前按下，拦在任何取值函数被叫之前。
            result: Promise.resolve().then(async (): Promise<Outcome<Result<SessionPromptInput, AppError>>> => {
                // nm-style: keep-branch — 起工前的取消检查点：已按停就原样交还中断，不碰任何取值函数。
                if (stopped) {
                    return new Cancelled("user-stop");
                }
                const workplace = await settle(source.getWorkplace());
                // nm-style: keep-branch — 取值函数被取消的分支原样交还，同纯传错；其后是拼装主体。
                if ("kind" in workplace) {
                    return workplace;
                }
                if (!workplace.ok) {
                    return new Completed(Result.err(workplace.error));
                }
                let filetree: string | undefined;
                if (PromptInputBuilder.usesFiletree(layout)) {
                    const rendered = await settle(source.getFiletree());
                    // nm-style: keep-branch — 同上：取消分支原样交还。
                    if ("kind" in rendered) {
                        return rendered;
                    }
                    if (!rendered.ok) {
                        return new Completed(Result.err(rendered.error));
                    }
                    filetree = rendered.value;
                }
                const messages = await settle(source.getMessages());
                // nm-style: keep-branch — 同上：取消分支原样交还。
                if ("kind" in messages) {
                    return messages;
                }
                if (!messages.ok) {
                    return new Completed(Result.err(messages.error));
                }
                const renderContext: PromptRenderContext = {
                    workplaceDisplay: workplace.value.workplaceDisplay,
                    workplaceFiles: workplace.value.files,
                    workplaceFingerprint: workplace.value.fingerprint,
                    now: source.getNow(),
                    filetree,
                    messages: messages.value,
                };
                const built = await render(layout, renderContext, { agentStepIndex });
                // 渲染没有检查点：按停落在它里面的，等它跑完在这里交还中断、不交结果。
                if (stopped) {
                    return new Cancelled("user-stop");
                }
                if (!built.ok) {
                    return new Completed(Result.err(built.error));
                }
                const tools: LlmToolDefinition[] = source.getTools().map((tool) => ({ name: tool.name, description: tool.description, inputSchema: { ...tool.inputSchema } }));
                return new Completed(Result.ok({ renderContext, input: tools.length > 0 ? { ...built.value, tools } : built.value }));
            }),
            abort: () => {
                stopped = true;
                inner?.abort();
            },
        };
    },
} as const;
