/**
 * Agent run resolve helper for mobile and desktop runtimes.
 *
 * @module domain/manager/agent/agent-resolve
 */

import { GENERAL_AGENT_ID } from "@/api/model/agent/general-agent.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { ErrorKey } from "@/api/common/errors/error-codes.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/**
 * run 解析链的已知失败集合（AGENT_NOT_CONFIGURED / AGENT_NOT_FOUND /
 * AGENT_MODEL_NOT_SET / AGENT_REFERENCED_NOT_FOUND）。
 *
 * R16 归一进核心：真源随本管理器下沉，`api/service/agent` 出口与
 * 应用层拼会话智能体标签的「智能体已删除」 归一判定都从这一份取。
 *
 * 形态收 namespace（对象装配守卫①不许模块级导出实例，`export const X = new Set`
 * 即红）：集合本体退到模块私有了，出口只留消费面用到的 has 读口——消费方
 * （会话 meta 归一判定）只调 has，Set 的其余成员从来没人用。
 */
const AGENT_RUN_RESOLVE_KEY_SET: ReadonlySet<ErrorKey> = new Set<ErrorKey>(["AGENT_NOT_CONFIGURED", "AGENT_NOT_FOUND", "AGENT_MODEL_NOT_SET", "AGENT_REFERENCED_NOT_FOUND"]);

/** run 解析链已知失败的归一判定读口（命名空间对象字面量，装配守卫放行形态）。 */
export const AGENT_RUN_RESOLVE_KEYS = {
    has(key: ErrorKey): boolean {
        return AGENT_RUN_RESOLVE_KEY_SET.has(key);
    },
} as const;

/**
 * Agent run 共享的 resolve 语义集合（mobile / desktop runtime 共用，登记内部行
 * agentResolveManager）：依赖经类内取值属性取，无内存状态。
 */
export class AgentResolveManager extends BaseManager {
    protected readonly row = "agentResolveManager";

    /** 当代 state 行（getCurrentAgentId / getCurrentModelId 两读口切片，PersistentState 结构满足）。 */
    private get persistentStateRepository() { return this.container.get("persistentStateRepository"); }

    /** 两层清单窄切片（agentManager 行：项目层覆盖全局）。 */
    private get agentManager() { return this.container.get("agentManager"); }

    /** 会话级智能体配置读口（sessionManager 行）。 */
    private get sessionManager() { return this.container.get("sessionManager"); }

    /** 已保存模型读口（解析助手消息的 vendorModelId 快照）。 */
    private get modelRepository() { return this.container.get("modelRepository"); }

    /** Resolves current agent id from state or registry fallback；state 读取失败沿 `Result.err` 回传。projectId 缺省时回落链只看全局层（无项目上下文的视图）。 */
    async resolveCurrentId(projectId?: string): Promise<Result<string | undefined, AppError>> {
        const fromState = await this.persistentStateRepository.getCurrentAgentId();
        if (!fromState.ok) { return Result.err(fromState.error); }
        if (fromState.value != null && fromState.value !== "") {
            return Result.ok(fromState.value);
        }
        // 没配指针就是默认的 general：先看项目层，项目层没有再看全局层。
        const fromProject = await this.agentManager.queryAgentFromProject(projectId ?? "", GENERAL_AGENT_ID);
        if (!fromProject.ok) {
            return Result.err(fromProject.error);
        }
        if (fromProject.value != null) {
            return Result.ok(GENERAL_AGENT_ID);
        }
        const fromGlobal = await this.agentManager.queryAgentFromGlobal(GENERAL_AGENT_ID);
        if (!fromGlobal.ok) {
            return Result.err(fromGlobal.error);
        }
        return Result.ok(fromGlobal.value != null ? GENERAL_AGENT_ID : undefined);
    }

    /** Loads agent definition for the current agent pointer；未配置/找不到 agent 沿 `Result.err` 回传（repository 未知异常仍走 throw 通道）。带 projectId 时项目层定义优先于全局层同名身份。 */
    // nm-style: keep-public — resolve 语义族成员（resolveCurrentId / resolveCurrentDefinition / resolveApplicationModelIdForRun 同族）：api 门面（agent-parts.service）与 desktop 的 OrThrow 壳双端消费，是多消费方的跨层单一入口。
    async resolveCurrentDefinition(projectId?: string): Promise<Result<{ agentId: string; definition: AgentDefinition }, AppError>> {
        const resolvedId = await this.resolveCurrentId(projectId);
        if (!resolvedId.ok) { return Result.err(resolvedId.error); }
        const agentId = resolvedId.value;
        if (agentId == null || agentId === "") {
            return Result.err(new AppError("AGENT_NOT_CONFIGURED"));
        }
        const definition = await this.resolveDefinitionForProject(projectId, agentId);
        if (!definition.ok) {
            if (AppErrorOps.is(definition.error, "AGENT_NOT_FOUND")) {
                return Result.err(new AppError("AGENT_NOT_FOUND", { agentId }));
            }
            return Result.err(definition.error);
        }
        return Result.ok({ agentId, definition: definition.value });
    }

    /** 按项目解析定义：项目层有效定义优先，其次全局层；projectId 缺省只看全局层。 */
    async resolveDefinitionForProject(projectId: string | undefined, agentId: string): Promise<Result<AgentDefinition, AppError>> {
        if (projectId != null && projectId.length > 0) {
            const project = await this.agentManager.queryAgentFromProject(projectId, agentId);
            if (!project.ok) {
                return Result.err(project.error);
            }
            if (project.value != null) {
                return Result.ok(project.value);
            }
        }
        const global = await this.agentManager.queryAgentFromGlobal(agentId);
        if (!global.ok) {
            return Result.err(global.error);
        }
        if (global.value == null) {
            return Result.err(new AppError("AGENT_NOT_FOUND", { detail: `agent not found: ${agentId}`, agentId }));
        }
        return Result.ok(global.value);
    }

    /**
   * 解析对话 Agent 的 savedModelId（智能体定义 pin 的模型优先，会话记录的模型兜底）。
   *
   * workspace 层已移除：不再从 state.getCurrentModelId() 回退。返回的
   * `workspaceModelId` 仅用于下游压缩评估等消费方，由 state 读取后透传，
   * 不参与 savedModelId 解析优先级。
   * 五期门⑦：state / sessions 的 `Result` 失败与「模型未设置」沿 `Result.err` 回传，
   * 由 turn loop（mapResolveError）/ 调用端点收口。
   */
    // nm-style: keep-public — resolve 语义族成员（api 门面 agent-parts.service 与 desktop OrThrow 壳双端消费），跨层单一入口保留。
    async resolveApplicationModelIdForRun(definition: AgentDefinition, sessionId?: string): Promise<Result<ResolvedRunModelIds, AppError>> {
        const currentModel = await this.persistentStateRepository.getCurrentModelId();
        if (!currentModel.ok) { return Result.err(currentModel.error); }
        const workspaceModelId = currentModel.value ?? "";
        let sessionModelId: string | undefined;
        if (sessionId != null && sessionId !== "") {
            const session = await this.sessionManager.queryById(sessionId);
            if (!session.ok) { return Result.err(session.error); }
            // 会话记录的兜底模型；空串归一化为 undefined（与 workspaceModelId 同约束）
            sessionModelId = session.value?.modelId || undefined;
        }
        const resolved = definition.model ?? sessionModelId;
        if (resolved == null || resolved === "") {
            return Result.err(new AppError("AGENT_MODEL_NOT_SET"));
        }
        return Result.ok({ savedModelId: resolved, workspaceModelId });
    }

    /** 按项目 + 会话解析运行时定义：会话持有的 agentId 走两层解析；引用的智能体不存在报 AGENT_REFERENCED_NOT_FOUND。 */
    async resolveDefinitionForSession(projectId: string, sessionId: string): Promise<Result<ResolvedAgentForSession, AppError>> {
        const session = await this.sessionManager.queryById(sessionId);
        if (!session.ok) {
            return Result.err(session.error);
        }
        const agentId = session.value?.agentId;
        if (agentId != null) {
            const definition = await this.resolveDefinitionForProject(projectId, agentId);
            if (!definition.ok) {
                // 解析失败归一 AGENT_REFERENCED_NOT_FOUND，保留原始错误消息便于诊断。
                return Result.err(new AppError("AGENT_REFERENCED_NOT_FOUND", { agentId, detail: definition.error.message }));
            }
            return Result.ok({ source: "session", agentId, definition: definition.value });
        }
        return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found or unconfigured: ${sessionId}`, kind: "session", id: sessionId }));
    }

    /**
     * 会话现在该用的模型名（写 `chat_message.model_name` 列）：会话绑定的智能体有有效定义
     * 就用定义上 pin 的模型，否则用会话记录的兜底模型，再按模型 id 取 vendorModelId。
     * 会话不存在、会话没绑智能体、两边都没配模型、模型查不到，一律报错，不悄悄落空列。
     */
    async resolveModelNameForSession(sessionId: string): Promise<Result<string, AppError>> {
        const foundSession = await this.sessionManager.queryById(sessionId);
        if (!foundSession.ok) {
            return Result.err(foundSession.error);
        }
        if (foundSession.value == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        const { projectId, agentId, modelId: sessionModelId } = foundSession.value;
        if (agentId == null) {
            return Result.err(new AppError("AGENT_NOT_CONFIGURED"));
        }
        const definition = await this.agentManager.queryMergedById(projectId, agentId);
        if (!definition.ok) {
            return Result.err(definition.error);
        }
        const modelId = definition.value?.model || sessionModelId;
        if (modelId == null || modelId === "") {
            return Result.err(new AppError("AGENT_MODEL_NOT_SET"));
        }
        const savedModel = await this.modelRepository.queryById({ id: modelId });
        if (!savedModel.ok) {
            return Result.err(savedModel.error);
        }
        if (savedModel.value == null) {
            return Result.err(new AppError("AGENT_MODEL_NOT_SET"));
        }
        return Result.ok(savedModel.value.vendorModelId);
    }
}

/** {@link AgentResolveManager.resolveDefinitionForSession} 的解析结果；runner 仅消费 definition。 */
export type ResolvedAgentForSession = {
    readonly source: "session";
    readonly agentId: string;
    readonly definition: AgentDefinition;
};

/** {@link AgentResolveManager.resolveApplicationModelIdForRun} 的解析结果：savedModelId 参与请求，workspaceModelId 供压缩评估透传。 */
type ResolvedRunModelIds = { savedModelId: string; workspaceModelId: string };
