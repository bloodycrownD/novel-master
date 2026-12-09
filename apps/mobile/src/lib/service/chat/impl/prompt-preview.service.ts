/**
 * 真实提示词预览（实现）：agent prompts + structured turns。
 * 端口见 `../port/prompt-preview.port.ts`。
 */
import {agentRulesService} from '@novel-master/core/service/agent';
import {type AgentDefinition} from '@novel-master/core/model/agent';
import {PromptService} from '@novel-master/core/service/prompt';
import {ThinkingContext} from '@novel-master/core/common';
import {type PromptPreviewTurn, type PromptRenderContext, type PromptSkillIndexEntry} from '@novel-master/core/model/prompt';
import {Result, AppError} from '@novel-master/core/common';
import {AssertionError} from '@novel-master/core/common';
import type {PromptPreviewServiceDeps, PromptPreviewService as PromptPreviewServicePort, PromptPreviewScope} from '../port/prompt-preview.port';

/** 与 core skill-tool 的 SKILL_TOOL_NAME 同值（core 未公开导出，本地常量）。 */
const SKILL_TOOL_NAME = 'skill';

/**
 * 预算技能索引（与 agent-runner 同源：effectiveSkills 生效清单）。
 *
 * D4 联动：resolve 后 registry 不含 skill（policy 禁用）时返回 undefined，
 * 预览不出现技能索引段——工具与索引同进退。
 * 失败沿 `Result.err` 接力：清单读取失败不静默降级成无索引。
 */
async function budget(coreSkills: PromptPreviewServiceDeps['coreSkills'], projectId: string, definition: AgentDefinition): Promise<Result<readonly PromptSkillIndexEntry[] | undefined, AppError>> {
    const registry = agentRulesService.resolveToolRegistry(definition);
    if (!registry.list().includes(SKILL_TOOL_NAME)) {
        return Result.ok(undefined);
    }
    const effective = await coreSkills().effectiveSkills(projectId);
    if (!effective.ok) {
        // 装配失败沿 Result.err 接力：清单读取失败不静默降级成无索引。
        return Result.err(effective.error);
    }
    const entries = effective.value
        .filter(s => s.effective)
        .map(s => ({
            name: s.name,
            displayName: s.displayName ?? s.name,
            description: s.description ?? '',
            domain: s.domain,
        }));
    return Result.ok(entries);
}

// nm-style: keep-public — 登记行 promptPreview 的工厂（registry.ts 唯一消费，spec §3.2）
export function createPromptPreview(deps: PromptPreviewServiceDeps): PromptPreviewServicePort {
    return {
        buildRealTurns: async (scope: PromptPreviewScope): Promise<Result<readonly PromptPreviewTurn[], AppError>> => {
            const resolved = await agentRulesService.resolveForProject({state: deps.state, agentRegistry: deps.agentRegistry, sessions: deps.sessions}, scope.projectId, scope.sessionId);
            if (!resolved.ok) return Result.err(resolved.error);
            const {definition} = resolved.value;
            const built = await deps.sessionPromptInput.build(scope, definition);
            if (!built.ok) return Result.err(built.error);
            if (built.value == null) {
                // 预览不传 shouldBail，弃权不可达——编程错误（error-matrix-final R3）。
                // nm-throw: keep — 本项目总纲约定：不变量破坏（代码写错才可达）走 AssertionError，
                // 不占产品错误码、不进 Result 业务失败通道；调用方不 catch 它，无人依赖其可恢复。
                throw new AssertionError('prompt preview 未传 shouldBail，弃权不应出现');
            }
            const {layout, ctx} = built.value;
            const skillsIndexResult = await budget(deps.coreSkills, scope.projectId, definition);
            if (!skillsIndexResult.ok) return Result.err(skillsIndexResult.error);
            const skillsIndex = skillsIndexResult.value;
            // 思考上下文偏好：预览与 wire 同口径（档位前置门 + 容量 1 保留单点在 core 纯函数）；
            // 判定链已下沉 core（PreviewThinkingContext.resolve），本地不再持有副本。
            const sessionConfig = await deps.sessions.getSessionAgentConfig(scope.sessionId);
            if (!sessionConfig.ok) return Result.err(sessionConfig.error);
            const thinkingContext = {
                preferences: deps.preferences,
                savedModels: deps.savedModelRepo,
                providers: deps.providerRepo,
                agentModelId: definition.model,
                sessionModelId: sessionConfig.value.modelId,
            };
            const thinking = await PromptService.resolvePreviewThinkingContext(thinkingContext);
            if (!thinking.ok) return Result.err(thinking.error);
            const {enabled, protocol, requestThinkingEnabled} = thinking.value;
            // 预览输入 ctx.messages 不含合成消息，但容量 1 判定只看 assistant 消息，
            // 判定代码与 wire 侧同一段，两侧保留集合一致（T-PV2）。
            const filteredMessages = ThinkingContext.applyForLlm(ctx.messages, {
                enabled,
                protocol,
                retainProtocolMinimum: false,
                requestThinkingEnabled,
            });
            const previewCtx: PromptRenderContext = skillsIndex != null ? {...ctx, skillsIndex, messages: filteredMessages} : {...ctx, messages: filteredMessages};
            const turns = await PromptService.previewTurns(layout, previewCtx, {includeThinkingBlocks: enabled});
            if (!turns.ok) return Result.err(turns.error);
            return Result.ok(turns.value);
        },
    };
}
