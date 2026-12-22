/**
 * Shared agent-run resolve helpers for mobile and desktop runtimes.
 *
 * @module domain/manager/agent/agent-run-shared
 */

import type { Agent } from "@/api/model/agent/agent.js";
import { GENERAL_AGENT_ID } from "@/api/model/agent/general-agent.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import type { Session } from "@/api/model/session/session.js";
import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { ErrorKey } from "@/api/common/errors/error-codes.js";
import { CoreContainer } from "@/api/registry/core-container.js";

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
 * Agent run resolve 语义的声明式依赖（`sessions` / `agentManager` / `state`）。
 *
 * `sessions` 用来读会话级智能体配置（`SessionAgentConfig`），service 层保证
 * 列 NULL 已被 migration 回填，调用方拿到的永远是规范化后的对象（会话不存在
 * 走 `Result.err`，NULL 不变量破坏仍 throw）。
 */
export interface AgentRunDeps {
    readonly state: {
        getCurrentAgentId(): Promise<Result<string | undefined, AppError>>;
        getCurrentModelId(): Promise<Result<string | undefined, AppError>>;
    };
    /** 两层清单的窄切片：按 projectId 合并（项目层覆盖全局；缺省仅全局层）。 */
    readonly agentManager: {
        queryMergedByProjectId(projectId?: string): Promise<Result<Agent[], AppError>>;
        getFromProject(projectId: string, agentId: string): Promise<Result<AgentDefinition, AppError>>;
        getFromGlobal(agentId: string): Promise<Result<AgentDefinition, AppError>>;
    };
    readonly sessions: {
        queryById(id: string): Promise<Result<Session | null, AppError>>;
    };
}

/**
 * Agent run 共享的 resolve 语义集合（mobile / desktop runtime 共用；原
 * AgentRunShared 对象字面量补成类，登记内部行 agentRunShared）：依赖构造参数
 * 改取值属性（对象装配拍板②）——state / agentManager / sessions 切片在用的
 * 时候才取，无内存状态，与原单例语义一致。
 */
export class AgentRunShared {
    /** 当代 state 行（getCurrentAgentId / getCurrentModelId 两读口切片，PersistentStateService 结构满足）。 */
    private get persistentStateRepository(): AgentRunDeps["state"] { return CoreContainer.get("persistentStateRepository"); }

    /** 两层清单窄切片（agentManager 行：项目层覆盖全局）。 */
    private get agentManager(): AgentRunDeps["agentManager"] { return CoreContainer.get("agentManager"); }

    /** 会话级智能体配置读口切片（sessions 行）。 */
    private get sessionManager(): AgentRunDeps["sessions"] { return CoreContainer.get("sessionManager"); }

    /** Resolves current agent id from state or registry fallback；state 读取失败沿 `Result.err` 回传。projectId 缺省时回落链只看全局层（无项目上下文的视图）。 */
    async resolveCurrentId(projectId?: string): Promise<Result<string | undefined, AppError>> {
        const fromState = await this.persistentStateRepository.getCurrentAgentId();
        if (!fromState.ok) { return Result.err(fromState.error); }
        if (fromState.value != null && fromState.value !== "") {
            return Result.ok(fromState.value);
        }
        const merged = await this.agentManager.queryMergedByProjectId(projectId);
        if (!merged.ok) {
            return Result.err(merged.error);
        }
        // 默认 general（valid 文件）；general 缺失/损坏时回落到按 id 排序的第一个有效 agent。
        return Result.ok(this.defaultAgentOf(merged.value)?.id);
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

    /** 清单里的默认 agent：valid general，其次按清单顺序第一个有效条目。 */
    private defaultAgentOf(agents: readonly Agent[]): Agent | undefined {
        return agents.find((agent) => agent.valid && agent.id === GENERAL_AGENT_ID) ?? agents.find((agent) => agent.valid);
    }

    /** 按项目解析定义：项目层有效定义优先，其次全局层；projectId 缺省只看全局层。 */
    async resolveDefinitionForProject(projectId: string | undefined, agentId: string): Promise<Result<AgentDefinition, AppError>> {
        let definition = await this.agentManager.getFromGlobal(agentId);
        if (projectId != null && projectId.length > 0) {
            const project = await this.agentManager.getFromProject(projectId, agentId);
            if (!project.ok && !AppErrorOps.is(project.error, "AGENT_NOT_FOUND")) {
                return Result.err(project.error);
            }
            if (project.ok) {
                definition = project;
            }
        }
        return definition;
    }

    /**
   * 解析对话 Agent 的 savedModelId（agent pin → session 覆盖）。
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
            // modelId 可选；空串归一化为 undefined（与 workspaceModelId 同约束）
            sessionModelId = session.value?.agentConfig?.modelId || undefined;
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
        const agentId = session.value?.agentConfig?.agentId;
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
}

/** {@link AgentRunShared.resolveDefinitionForSession} 的解析结果；runner 仅消费 definition。 */
export type ResolvedAgentForSession = {
    readonly source: "session";
    readonly agentId: string;
    readonly definition: AgentDefinition;
};

/** {@link AgentRunShared.resolveApplicationModelIdForRun} 的解析结果：savedModelId 参与请求，workspaceModelId 供压缩评估透传。 */
type ResolvedRunModelIds = { savedModelId: string; workspaceModelId: string };
