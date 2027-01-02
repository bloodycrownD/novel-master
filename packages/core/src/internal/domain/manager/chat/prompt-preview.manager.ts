/**
 * 真实提示词预览编排管理器（R6 · desktop prompt-preview.service 与 mobile
 * prompt-preview.service 的合并单源）：agent prompts + structured turns。
 *
 * 链路（§二 R6）：AgentManager.queryDefinitionBySession → TurnToolManager.queryTurnTools →
 * PromptInputManager.build（只拼提示词，与 run-agent-turn 同源）→
 * 会话当前模型（ModelManager.queryBySession）→ previewThinkingContext → ThinkingContextFilter.applyForLlm →
 * PromptBuilder.previewTurns。
 *
 * @module domain/manager/chat/prompt-preview
 */

import type { Session } from "@/api/model/session/session.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { ThinkingContextFilter } from "@/internal/domain/component/prompt/thinking-context.filter.js";
import { DEFAULT_LLM_PROTOCOL, type LlmProtocolKind } from "@/api/model/llm/index.js";
import type { PromptRenderContext } from "@/api/model/prompt/prompt-render-context.js";
import type { PromptPreviewTurn } from "@/api/model/prompt/prompt-preview.js";
import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";

/** 预览思考上下文解析结果。 */
export interface ResolvedPreviewThinkingContext {
    readonly enabled: boolean;
    readonly requestThinkingEnabled: boolean;
    readonly protocol: LlmProtocolKind;
}

/**
 * 预览思考上下文解析集合（原 component/prompt/resolve-preview-thinking-context
 * 的编排体按方向守卫修整迁入本管理器——§5.1 规则体的 IO 编排（偏好读、档位查、
 * 协议推断经 repo 切片）是 manager 职责，component 不向上引 manager/repo）：
 * 与 wire 侧同源（边界判定在 apply-thinking-context-for-llm 纯函数，本集合只
 * 负责喂给它之前的「偏好 + 档位 + 协议」快照）。
 *
 * - savedModelId 由调用方按 `ModelManager.queryBySession` 解析后传入，再由
 *   savedModels.findById 读档位（`thinkingLevel !== "off"`）；取不到模型时按
 *   true 兜底（档位按开态参与判定）。
 * - 协议经 LlmProtocol.fromModelId 推断（manager/chat → manager/provider
 *   跨功能编排，R3 登记表放行）；savedModelId 缺失时兜底 anthropic。
 * - 预览不展示协议最低保留（`retainProtocolMinimum` 由调用方置 false，不向用户暴露）。
 */
/** 预览思考上下文解析集合（原 PreviewThinkingContext 静态对象补成类，登记内部行 previewThinkingContext）。 */
export class PreviewThinkingContext {
    /** 偏好读口（内部行 preferences）：「思考内容进入上下文」开关经它现取。 */
    private get preferences() { return CoreContainer.get("persistentPreferences"); }

    /** 已保存模型仓储行：savedModel 档位读数经它按当代连接现取。 */
    private get modelRepository() { return CoreContainer.get("modelRepository"); }

    /** 解析预览用的思考上下文快照（双端 prompt-preview 各调一次）；偏好/读档失败沿 `Result.err` 回传。savedModelId 缺省表示会话没有模型。 */
    async resolve(savedModelId?: string): Promise<Result<ResolvedPreviewThinkingContext, AppError>> {
        const enabledPref = await this.preferences.getThinkingContextEnabled();
        if (!enabledPref.ok) {
            return Result.err(enabledPref.error);
        }
        const enabled = enabledPref.value;
        let requestThinkingEnabled = true;
        let protocol: LlmProtocolKind = DEFAULT_LLM_PROTOCOL;
        if (savedModelId != null && savedModelId !== "") {
            const saved = await this.modelRepository.queryById({ id: savedModelId });
            if (!saved.ok) {
                return Result.err(saved.error);
            }
            if (saved.value != null) {
                requestThinkingEnabled = saved.value.settings.thinkingLevel !== "off";
            }
            protocol = await CoreContainer.get("llmProtocolManager").fromModelId(savedModelId);
        }
        return Result.ok({ enabled, requestThinkingEnabled, protocol });
    }
}

/** 真实提示词预览编排管理器。 */
export class PromptPreviewManager {
    /** 提示词输入（内部行 promptInputManager）：预览经它的读口入口 build 取到拼好的输入。 */
    private get promptInput() { return CoreContainer.get("promptInputManager"); }

    /** 回合工具解析（内部行 turnToolManager）：按会话解析定义与这一步的工具实体。 */
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
// nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get agentManager() { return CoreContainer.get("agentManager"); }
    private get turnToolManager() { return CoreContainer.get("turnToolManager"); }


    /** 会话仓储（预览入口按 sessionId 读一次会话行）。 */
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get sessionRepository() { return CoreContainer.get("sessionRepository"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get modelManager() { return CoreContainer.get("modelManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get previewThinkingContext() { return CoreContainer.get("previewThinkingContext"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get promptBuilder() { return CoreContainer.get("promptBuilder"); }

    /** 按 sessionId 读会话行一次，再交 {@link buildRealTurns} 组装（api 服务入口）。 */
    // nm-style: keep-public — R6 预览入口（api 服务 previewRealTurns 消费的跨层唯一入口）。
    async previewRealTurns(sessionId: string): Promise<Result<readonly PromptPreviewTurn[], AppError>> {
        const found = await this.sessionRepository.queryById(sessionId, { deleted: false });
        if (!found.ok) {
            return Result.err(found.error);
        }
        if (found.value == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        return this.buildRealTurns(found.value);
    }

    /** 真实提示词预览：按轮聚合的 structured turns；失败沿 Result 通道。 */
    // nm-style: keep-public — R6 预览九步链本体：唯一消费是 api 服务 previewRealTurns 成员（跨层唯一入口，服务只补装配不变量闸），检测器生产口径不含 packages/core/src/api 层引用，管理器承载 deps 组装不变量、物理上无法内联进 api 层。
    async buildRealTurns(session: Session): Promise<Result<readonly PromptPreviewTurn[], AppError>> {
        // ① 会话提示词输入组装（预览没有中止点，产物一定非空）：先按会话解析定义，再解析这一步的工具实体，最后拼装。
        // 预览从不按停，build 只会交回完成分支；交回了别的分支说明拼装侧违约。
        const definition = await this.agentManager.queryDefinitionBySession(session);
        if (!definition.ok) {
            return Result.err(definition.error);
        }
        const turnTools = await this.turnToolManager.queryTurnTools(session, definition.value);
        if (!turnTools.ok) {
            return Result.err(turnTools.error);
        }
        const outcome = await this.promptInput.build(session, undefined, { definition: definition.value, tools: turnTools.value }).result;
        // nm-style: keep-branch — 违约分支只能早退，改成肯定条件会把后面整段缩进一层。
        if (outcome.kind !== "completed") {
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", {detail: "prompt input build settled without completing"}));
        }
        const built = outcome.value;
        if (!built.ok) {
            return Result.err(built.error);
        }
        const { layout, renderContext } = built.value;
        // ④ 会话现在该用的模型（思考档位读数）；没有模型时按默认思考上下文继续。
        const model = await this.modelManager.queryBySession(session);
        if (!model.ok && !AppErrorOps.is(model.error, "AGENT_MODEL_NOT_SET")) {
            return Result.err(model.error);
        }
        // ⑤ 思考上下文偏好：预览与 wire 同口径（档位前置门 + 容量 1 保留单点在 core 纯函数）。
        const thinkingResult = await this.previewThinkingContext.resolve(model.ok ? model.value.id : undefined);
        if (!thinkingResult.ok) {
            return Result.err(thinkingResult.error);
        }
        const thinking = thinkingResult.value;
        // ⑥ 预览输入 renderContext.messages 不含合成消息，但容量 1 判定只看 assistant 消息，
        // 判定代码与 wire 侧同一段，两侧保留集合一致（T-PV2）。
        const filteredMessages = ThinkingContextFilter.applyForLlm(renderContext.messages, {
            enabled: thinking.enabled,
            protocol: thinking.protocol,
            retainProtocolMinimum: false,
            requestThinkingEnabled: thinking.requestThinkingEnabled,
        });
        const previewCtx: PromptRenderContext = { ...renderContext, messages: filteredMessages };
        // ⑦ structured turns。
        const turns = await this.promptBuilder.previewTurns(layout, previewCtx, { includeThinkingBlocks: thinking.enabled });
        if (!turns.ok) {
            return Result.err(turns.error);
        }
        return Result.ok(turns.value);
    }
}
