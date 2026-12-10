/**
 * 真实提示词预览编排管理器（R6 · desktop prompt-preview.service 与 mobile
 * prompt-preview.service 的合并单源）：agent prompts + structured turns。
 *
 * 链路（§二 R6）：resolveForProject → sessionPromptInput → 技能预算（与
 * run-agent-turn 发送编排同源：effectiveSkills 生效清单，复用不重写）→
 * sessionAgentConfig → previewThinkingContext → ThinkingContext.applyForLlm →
 * PromptBuilder.previewTurns。
 *
 * AssertionError 弃权通道归属预览链：预览固定不传 shouldBail，核心编排内
 * sessionPromptInput 的 null 分支不可达时按现口径抛 AssertionError——nm-throw
 * keep 注释与文案自两端适配器逐字随迁（desktop prompt-preview.service.ts:45 /
 * mobile prompt-preview.service.ts:57）。
 *
 * @module domain/manager/chat/prompt-preview
 */

// 迁移衔接注记：PreviewThinkingContext 规则体按 §5.1 由 core-prompt-tokenizer
// 迁 internal/domain/component/prompt/，ThinkingContext 本体按 §一表 17 迁
// component/prompt——两者迁移落地后本文件的 import 行改指新路径（manager→component 合法）。
import { AssertionError } from "@/api/common/assert.js";
import { ThinkingContext } from "@/api/common/prompt/apply-thinking-context-for-llm.manager.js";
import { PreviewThinkingContext } from "@/api/service/prompt/impl/resolve-preview-thinking-context.service.js";
import { BuiltinToolProbe } from "@/internal/domain/component/agent/builtin-tool-probe.js";
import { AgentTools } from "@/internal/domain/manager/agent/resolve-agent-tools.manager.js";
import { AgentProjectResolver } from "@/internal/domain/manager/agent/resolve-agent-for-project.manager.js";
import type { AgentRunDeps } from "@/internal/domain/manager/agent/agent-run-shared.manager.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import { SessionPromptInputManager, type SessionPromptInputBundle } from "@/internal/domain/manager/chat/session-prompt-input.manager.js";
import { PromptBuilder } from "@/internal/domain/manager/prompt/render-prompt.manager.js";
import { SkillsManager } from "@/internal/domain/manager/skills/skills.manager.js";
import { SKILL_TOOL_NAME } from "@/internal/domain/model/tool/tool.js";
import type { PromptRenderContext, PromptSkillIndexEntry } from "@/api/model/prompt/prompt-render-context.js";
import type { PromptPreviewTurn } from "@/api/model/prompt/prompt-preview.js";
import type { SavedModelRepository } from "@/internal/domain/repo/provider/port/saved-model.port.js";
import type { ProviderRepository } from "@/internal/domain/repo/provider/port/provider.port.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";

/** 预览编排依赖（装配面注入；偏好与 repo 用窄切片，不引服务端口）。 */
export interface PromptPreviewManagerDeps {
    /** 项目域 Agent 解析依赖（AgentProjectResolver.resolve 的入参形状）。 */
    readonly agentRun: AgentRunDeps;
    /** 会话提示词输入组装管理器（R7）。 */
    readonly sessionPromptInput: SessionPromptInputManager;
    /** 技能读口（effectiveSkills 生效清单预算用）。 */
    readonly skills: () => SkillsManager;
    /** 偏好端口窄切片：读「思考内容进入上下文」开关。 */
    readonly preferences: { getThinkingContextEnabled(): Promise<Result<boolean, AppError>> };
    /** 已保存模型仓库窄切片：读思考档位、参与协议推断。 */
    readonly savedModels: Pick<SavedModelRepository, "findById">;
    /** 服务商仓库窄切片：参与协议推断。 */
    readonly providers: Pick<ProviderRepository, "findById">;
}

/** 真实提示词预览编排管理器（预览固定不传 shouldBail，弃权分支不可达）。 */
export class PromptPreviewManager {
    constructor(private readonly deps: PromptPreviewManagerDeps) {}

    /** 预算技能索引（与 agent-runner 同源：effectiveSkills 生效清单）。 */
    private async budgetSkillsIndex(projectId: string, definition: AgentDefinition): Promise<Result<readonly PromptSkillIndexEntry[] | undefined, AppError>> {
        // D4 联动：resolve 后 registry 不含 skill（policy 禁用）时保持 undefined，
        // 预览不出现技能索引段——工具与索引同进退。
        const toolRegistry = AgentTools.resolveRegistry(BuiltinToolProbe.registry(), definition);
        if (!toolRegistry.list().includes(SKILL_TOOL_NAME)) {
            return Result.ok(undefined);
        }
        const effective = await this.deps.skills().effectiveSkills(projectId);
        if (!effective.ok) {
            // 装配失败沿 Result.err 接力：清单读取失败不静默降级成无索引。
            return Result.err(effective.error);
        }
        return Result.ok(effective.value
            .filter((s) => s.effective)
            .map((s) => ({
                name: s.name,
                displayName: s.displayName ?? s.name,
                description: s.description ?? "",
                domain: s.domain,
            })));
    }

    /** 真实提示词预览：按轮聚合的 structured turns；失败沿 Result 通道。 */
    async buildRealTurns(scope: { projectId: string; sessionId: string }): Promise<Result<readonly PromptPreviewTurn[], AppError>> {
        // ① resolveForProject（Err 并进本编排通道）。
        const resolvedAgent = await AgentProjectResolver.resolve(this.deps.agentRun, scope.projectId, scope.sessionId);
        if (!resolvedAgent.ok) return Result.err(resolvedAgent.error);
        const definition = resolvedAgent.value.definition;
        // ② 会话提示词输入组装（预览不传 shouldBail）。
        const built = await this.deps.sessionPromptInput.build(scope, definition);
        if (!built.ok) return Result.err(built.error);
        const bundle: SessionPromptInputBundle | null = built.value;
        if (bundle == null) {
            // 预览不传 shouldBail，弃权不可达——编程错误（error-matrix-final R3 后
            // build 返回值含 null），按不变量破断言出。
            // nm-throw: keep — 本项目编程错误约定：不变量破坏（预览固定不传 shouldBail，弃权分支代码写错才可达），按总纲走 AssertionError，不占产品码，依赖方 IPC 兜底转码收口
            throw new AssertionError("prompt preview 未传 shouldBail，弃权不应出现");
        }
        const { layout, ctx } = bundle;
        // ③ 技能预算（与 agent-runner 同源：effectiveSkills 生效清单）。
        const skillsIndexResult = await this.budgetSkillsIndex(scope.projectId, definition);
        if (!skillsIndexResult.ok) return Result.err(skillsIndexResult.error);
        const skillsIndex = skillsIndexResult.value;
        // ④ 会话智能体配置（思考档位会话覆盖读数）。
        const sessionConfig = await this.deps.agentRun.sessions.getSessionAgentConfig(scope.sessionId);
        if (!sessionConfig.ok) return Result.err(sessionConfig.error);
        // ⑤ 思考上下文偏好：预览与 wire 同口径（档位前置门 + 容量 1 保留单点在 core 纯函数）。
        const thinkingResult = await PreviewThinkingContext.resolve({
            preferences: this.deps.preferences,
            savedModels: this.deps.savedModels,
            providers: this.deps.providers,
            agentModelId: definition.model,
            sessionModelId: sessionConfig.value.modelId,
        });
        if (!thinkingResult.ok) return Result.err(thinkingResult.error);
        const thinking = thinkingResult.value;
        // ⑥ 预览输入 ctx.messages 不含合成消息，但容量 1 判定只看 assistant 消息，
        // 判定代码与 wire 侧同一段，两侧保留集合一致（T-PV2）。
        const filteredMessages = ThinkingContext.applyForLlm(ctx.messages, {
            enabled: thinking.enabled,
            protocol: thinking.protocol,
            retainProtocolMinimum: false,
            requestThinkingEnabled: thinking.requestThinkingEnabled,
        });
        const previewCtx: PromptRenderContext = skillsIndex != null ? { ...ctx, skillsIndex, messages: filteredMessages } : { ...ctx, messages: filteredMessages };
        // ⑦ structured turns。
        const turns = await PromptBuilder.previewTurns(layout, previewCtx, { includeThinkingBlocks: thinking.enabled });
        if (!turns.ok) return Result.err(turns.error);
        return Result.ok(turns.value);
    }
}
