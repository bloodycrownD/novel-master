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

import { AssertionError } from "@/api/common/assert.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import { ThinkingContext } from "@/internal/domain/component/prompt/apply-thinking-context-for-llm.js";
import { LlmProtocol } from "@/internal/domain/manager/provider/infer-llm-protocol-from-model-id.manager.js";
import { BuiltinToolProbe } from "@/internal/domain/component/agent/builtin-tool-probe.js";
import { AgentTools } from "@/internal/domain/manager/agent/resolve-agent-tools.manager.js";
import { AgentProjectResolver } from "@/internal/domain/manager/agent/resolve-agent-for-project.manager.js";
import { SqliteSavedModelRepository } from "@/internal/domain/repo/provider/impl/sqlite-saved-model.repository.js";
import { SqliteProviderRepository } from "@/internal/domain/repo/provider/impl/sqlite-provider.repository.js";
import type { AgentRunDeps } from "@/internal/domain/manager/agent/agent-run-shared.manager.js";
import type { LlmProtocolKind } from "@/internal/domain/model/llm/llm-protocol-types.js";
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

/**
 * 偏好端口窄切片（签名照抄 persistent-preferences 域 getThinkingContextEnabled，
 * 只收本编排用的一成员）。
 */
type PreviewThinkingPreferences = {
    getThinkingContextEnabled(): Promise<Result<boolean, AppError>>;
};

/** 预览思考上下文解析入参（偏好/repo 窄切片 + 已解析的模型 id）。 */
export interface ResolvePreviewThinkingContextInput {
    readonly preferences: PreviewThinkingPreferences;
    readonly savedModels: Pick<SavedModelRepository, "findById">;
    readonly providers: Pick<ProviderRepository, "findById">;
    /** agent pin 模型（优先于会话覆盖）。 */
    readonly agentModelId?: string;
    /** 会话级模型覆盖（`SessionAgentConfig` 的 `modelId`）。 */
    readonly sessionModelId?: string;
}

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
 * - savedModelId 解析优先级与 wire 侧一致：agent pin 模型 → 会话 modelId 覆盖，
 *   再 savedModels.findById 读档位（`thinkingLevel !== "off"`）；取不到模型时按
 *   true 兜底（档位按开态参与判定）。
 * - 协议经 LlmProtocol.fromSavedModelId 推断（manager/chat → manager/provider
 *   跨功能编排，R3 登记表放行）；savedModelId 缺失时兜底 anthropic。
 * - 预览不展示协议最低保留（`retainProtocolMinimum` 由调用方置 false，不向用户暴露）。
 */
/** 预览思考上下文解析集合（原 PreviewThinkingContext 静态对象补成类，登记内部行 previewThinkingContext）。 */
export class PreviewThinkingContext {
    /** 解析预览用的思考上下文快照（双端 prompt-preview 各调一次）；偏好/读档失败沿 `Result.err` 回传。 */
    async resolve(input: ResolvePreviewThinkingContextInput): Promise<Result<ResolvedPreviewThinkingContext, AppError>> {
        const { preferences, savedModels, providers, agentModelId, sessionModelId } = input;
        const enabledPref = await preferences.getThinkingContextEnabled();
        if (!enabledPref.ok) return Result.err(enabledPref.error);
        const enabled = enabledPref.value;
        const savedModelId = agentModelId ?? sessionModelId;
        let requestThinkingEnabled = true;
        if (savedModelId != null && savedModelId !== "") {
            const saved = await savedModels.findById(savedModelId);
            if (!saved.ok) return Result.err(saved.error);
            if (saved.value != null) {
                requestThinkingEnabled = saved.value.settings.generation.thinkingLevel !== "off";
            }
        }
        const protocol = savedModelId != null && savedModelId !== "" ? await LlmProtocol.fromSavedModelId(savedModelId, savedModels, providers) : "anthropic";
        return Result.ok({ enabled, requestThinkingEnabled, protocol });
    }
}

/** 真实提示词预览编排管理器（预览固定不传 shouldBail，弃权分支不可达）。 */
export class PromptPreviewManager {
    private get conn() { return CoreInternal.get("conn"); }

    /** 项目域 Agent 解析依赖（AgentProjectResolver.resolve 的入参形状），按行现取。 */
    private get agentRun(): AgentRunDeps {
        return {
            state: CoreInternal.get("state"),
            agentRegistry: CoreInternal.get("agentRegistry"),
            sessions: { getSessionAgentConfig: (id) => CoreInternal.get("sessions").getSessionAgentConfig(id) },
        };
    }

    /** 会话提示词输入组装管理器（R7）：无状态，取用时现取。 */
    private get sessionPromptInput() { return new SessionPromptInputManager(); }

    /** 技能读口（effectiveSkills 生效清单预算用；SkillsManager 依赖在类内取值属性取，现造即可）。 */
    private get skills() {
        return () => new SkillsManager();
    }

    /** 偏好端口窄切片：读「思考内容进入上下文」开关。 */
    private get preferences() { return CoreInternal.get("preferences"); }

    /** 已保存模型仓库窄切片：读思考档位、参与协议推断。 */
    private get savedModels() { return new SqliteSavedModelRepository(this.conn); }

    /** 服务商仓库窄切片：参与协议推断。 */
    private get providers() { return new SqliteProviderRepository(this.conn); }

    /** 真实提示词预览：按轮聚合的 structured turns；失败沿 Result 通道。 */
    // nm-style: keep-public — R6 预览九步链本体：唯一消费是 api 服务 previewRealTurns 成员（跨层唯一入口，服务只补装配不变量闸），检测器生产口径不含 packages/core/src/api 层引用，管理器承载 deps 组装不变量、物理上无法内联进 api 层。
    async buildRealTurns(scope: { projectId: string; sessionId: string }): Promise<Result<readonly PromptPreviewTurn[], AppError>> {
        // ① resolveForProject（Err 并进本编排通道）。
        const resolvedAgent = await AgentProjectResolver.resolve(this.agentRun, scope.projectId, scope.sessionId);
        if (!resolvedAgent.ok) return Result.err(resolvedAgent.error);
        const definition = resolvedAgent.value.definition;
        // ② 会话提示词输入组装（预览不传 shouldBail）。
        const built = await this.sessionPromptInput.build(scope, definition);
        if (!built.ok) return Result.err(built.error);
        const bundle: SessionPromptInputBundle | null = built.value;
        if (bundle == null) {
            // 预览不传 shouldBail，弃权不可达——编程错误（error-matrix-final R3 后
            // build 返回值含 null），按不变量破断言出。
            // nm-throw: keep — 本项目编程错误约定：不变量破坏（预览固定不传 shouldBail，弃权分支代码写错才可达），按总纲走 AssertionError，不占产品码，依赖方 IPC 兜底转码收口
            throw new AssertionError("prompt preview 未传 shouldBail，弃权不应出现");
        }
        const { layout, ctx } = bundle;
        // ③ 技能预算（与 agent-runner 同源：effectiveSkills 生效清单）。D4 联动：
        // resolve 后 registry 不含 skill（policy 禁用）时保持 undefined，预览不出现
        // 技能索引段——工具与索引同进退；清单读取失败沿 Result.err 接力不静默降级。
        const previewToolRegistry = AgentTools.resolveRegistry(BuiltinToolProbe.registry(), definition);
        let skillsIndex: readonly PromptSkillIndexEntry[] | undefined = undefined;
        if (previewToolRegistry.list().includes(SKILL_TOOL_NAME)) {
            const effective = await this.skills().effectiveSkills(scope.projectId);
            if (!effective.ok) return Result.err(effective.error);
            skillsIndex = effective.value
                .filter((s) => s.effective)
                .map((s) => ({
                    name: s.name,
                    displayName: s.displayName ?? s.name,
                    description: s.description ?? "",
                    domain: s.domain,
                }));
        }
        // ④ 会话智能体配置（思考档位会话覆盖读数）。
        const sessionConfig = await this.agentRun.sessions.getSessionAgentConfig(scope.sessionId);
        if (!sessionConfig.ok) return Result.err(sessionConfig.error);
        // ⑤ 思考上下文偏好：预览与 wire 同口径（档位前置门 + 容量 1 保留单点在 core 纯函数）。
        const thinkingResult = await CoreInternal.get("previewThinkingContext").resolve({
            preferences: this.preferences,
            savedModels: this.savedModels,
            providers: this.providers,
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
