/**
 * prompt 编排与 token 会话读口的装配出口（`@novel-master/core/factory` 经
 * tokenizer 段）：R6/R7 编排管理器（PromptPreviewManager /
 * SessionPromptInputManager）与 R15 会话读口依赖（PromptTokenUsageSessionDeps）
 * 都是模块级单例的装配期挂载槽（mountOrchestration / mountSessionDeps），
 * manager 与仓储的组装知识收在本工厂（apps 装配面按 conn + 切片一行接线，
 * 与 agent-service-factory.createRegistry 的内联装配同款）。
 *
 * 宿主切片全部走公开端口/服务类型；saved-model / provider 仓储与会话 KKV、
 * skills 管理器、workplace 管理器按 conn 现造（「核心内部链不吃工厂产物」
 * 惯例：workplace 管理器按 create-workplace-service 同一装配式直构——门面
 * 没有 listDirRules，组装链的可见消息 workplace 装配依赖它）。
 *
 * @module api/factory/tokenizer/mount-prompt-orchestration
 */

import { PromptService } from "@/api/service/prompt/impl/prompt.service.js";
import { PromptPreviewManager } from "@/internal/domain/manager/chat/prompt-preview.manager.js";
import { SessionPromptInputManager } from "@/internal/domain/manager/chat/session-prompt-input.manager.js";
import { PromptTokenUsage } from "@/internal/domain/manager/tokenizer/prompt-usage.manager.js";
import { SqliteSavedModelRepository } from "@/internal/domain/repo/provider/impl/sqlite-saved-model.repository.js";
import { SqliteProviderRepository } from "@/internal/domain/repo/provider/impl/sqlite-provider.repository.js";
import { createSessionKkvService } from "@/internal/domain/repo/session-kkv/create-session-kkv-service.js";
import { SkillsManager } from "@/internal/domain/manager/skills/skills.manager.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteWorkplaceRepository } from "@/internal/domain/repo/workplace/impl/sqlite-workplace.repository.js";
import { SqliteSmartSortRuleRepository } from "@/internal/domain/repo/smart-sort-rule/impl/sqlite-smart-sort-rule.repository.js";
import { SmartSortRuleServiceFactory } from "@/api/factory/smart-sort-rule/create-smart-sort-rule.service.js";
import { WorkplaceManager } from "@/internal/domain/manager/workplace/workplace.manager.js";
import { VfsRuntimeFactory } from "@/api/factory/vfs/vfs-runtime-factory.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { PersistentStateService } from "@/api/service/persistent-state/port/persistent-state.port.js";
import type { AgentRegistryService } from "@/api/service/agent/port/agent-registry.port.js";
import type { SessionRuntimeService, MessageRuntimeService } from "@/api/service/chat/port/runtime-slice.port.js";
import type { ProviderModelService } from "@/api/service/provider/port/provider-model.port.js";

/** 宿主装配切片：全部为两端 runtime 装配面现成变量（公开端口/服务类型）。 */
export interface PromptOrchestrationHostDeps {
    readonly conn: TdbcConnection;
    /** 工作区当前 agent / 模型指针（agent 解析链 + R15 兜底探测段）。 */
    readonly state: PersistentStateService;
    /** 两层 agent 清单读口（解析链 current-agent 回落段）。 */
    readonly agentRegistry: AgentRegistryService;
    /** 会话读口切片（会话级 agent 配置 = 模型解析链 session.modelId 段）。 */
    readonly sessions: SessionRuntimeService;
    /** 消息读口切片（R7 可见消息组装 / R15 兜底序列化段）。 */
    readonly messages: MessageRuntimeService;
    /** 偏好窄切片（预览思考上下文开关）。 */
    readonly preferences: { getThinkingContextEnabled(): Promise<Result<boolean, AppError>> };
    /** 服务商模型读口（token counter override 解析与上下文窗口查询）。 */
    readonly providerModels: ProviderModelService;
}

/**
 * 装配期一次接线两个挂载槽：`PromptService.mountOrchestration`（R6/R7 编排，
 * session-prompt-input / prompt-preview 两壳的计算段消费）与
 * `PromptTokenUsage.mountSessionDeps`（R15 会话读口，chat-prompt-tokens 的
 * estimateSession / estimateSessionFallback 消费）。重复调用覆盖（模块级
 * 单例的依赖只能装配期注入）；estimateSession / buildSessionPromptInput /
 * previewRealTurns 调用前必须完成本装配（未挂载沿 AssertionError 拒绝）。
 */
// nm-style: keep-public — 跨包唯一装配入口：manager/仓储组装知识必须留在 core
// 内部（PromptPreviewManager 等不出公开桶），唯一生产调用方在 apps/desktop，
// 物理上无法内联到调用点。
// nm-style: keep-bare — 两端 runtime 装配的公共接线入口：内联会把 manager/仓储
// 组装知识撒回 apps 装配面，违背本工厂的收口点。
export function mountPromptOrchestration(deps: PromptOrchestrationHostDeps): void {
    const { conn } = deps;
    // smart 规则装配与 WorkplaceServiceFactory.create 同一表达式（§5.4）。
    const smartSortRuleService = SmartSortRuleServiceFactory.create({ conn });
    const sessionKkv = createSessionKkvService(conn);
    const savedModels = new SqliteSavedModelRepository(conn);
    const treeVfsAt = () => VfsRuntimeFactory.createTreeService({ conn });
    // 技能读口（skillAttach hydrate / effectiveSkills 预算；SkillsServiceFactory
    // 同款内联构造，preview 需要 SkillsManager 本体而非门面）。
    const skillsAt = () => new SkillsManager({ conn, vfs: treeVfsAt() });
    const agentRun = {
        state: deps.state,
        agentRegistry: deps.agentRegistry,
        sessions: { getSessionAgentConfig: (id: string) => deps.sessions.getSessionAgentConfig(id) },
    };
    // 目录规则组装通道（R7 workplace 段）：按 create-workplace-service 同一装配式
    // 内部直构管理器（门面没有 listDirRules，组装链依赖完整端口面）。
    const workplaceAt = (rootPath: string) => new WorkplaceManager({
        conn,
        rootPath,
        vfs: new SqliteVfsEntryRepository(conn),
        workplace: new SqliteWorkplaceRepository(conn),
        smartRules: () => smartSortRuleService.listCompiledRules(),
        smartRuleRows: () => new SqliteSmartSortRuleRepository(conn).listOrdered(),
    });
    const sessionPromptInput = new SessionPromptInputManager({
        agentRun,
        messages: { listBySession: (sessionId, options, hooks) => deps.messages.listBySession(sessionId, options, hooks) },
        sessionKkv,
        vfs: treeVfsAt,
        workplaceAt,
        skills: skillsAt,
    });
    const preview = new PromptPreviewManager({
        agentRun,
        sessionPromptInput,
        skills: skillsAt,
        preferences: { getThinkingContextEnabled: () => deps.preferences.getThinkingContextEnabled() },
        savedModels,
        providers: new SqliteProviderRepository(conn),
    });
    PromptService.mountOrchestration({ preview, sessionPromptInput });
    PromptTokenUsage.mountSessionDeps({
        // build 闭包到 manager 本体（而非 PromptService 壳）：shouldBail 判据要
        // 透传进 build 分段弃权检查点，壳签名只收 scope 装不下。
        sessionPromptInput: { build: (scope, definition, options) => sessionPromptInput.build(scope, definition, options) },
        sessions: { getSessionAgentConfig: (id) => deps.sessions.getSessionAgentConfig(id) },
        providerModels: {
            getTokenCounterMode: (savedModelId) => deps.providerModels.getTokenCounterMode(savedModelId),
            getContextWindow: (savedModelId) => deps.providerModels.getContextWindow(savedModelId),
        },
        savedModels,
        sessionKkv,
        messages: { listBySession: (sessionId) => deps.messages.listBySession(sessionId) },
        workspaceModel: { getCurrentModelId: () => deps.state.getCurrentModelId() },
    });
}
