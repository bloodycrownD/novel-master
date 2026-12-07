/**
 * 按项目 + 会话解析运行时 Agent 定义。
 *
 * 两层解析（变更点 31 / G-38）：定义文件全局与项目两层存放，registry.get
 * 按 projectId 做项目层优先回落全局的解析——「项目智能体功能已下线」的
 * 单层 void 随两层清单恢复。会话始终独立持有 agentId；
 * session.agentId 不存在时收 `Result.err(AGENT_REFERENCED_NOT_FOUND)`。
 *
 * @module service/agent/impl/resolve-agent-for-project.service
 */

import { AppError } from "@/internal/errors/app-error.js";
import { Result } from "@/internal/errors/either.js";
import type { AgentDefinition } from "@/internal/domain/model/agent/agent-definition.js";
import type { ProjectService } from "@/api/service/chat/port.js";
import { type AgentRunRuntimePort } from "@/internal/domain/manager/agent/agent-run-shared.manager.js";

/**
 * 项目域 Agent 解析结果；runner 仅消费 definition。
 */
export type ResolvedAgentForProject = {
    readonly source: "session";
    readonly agentId: string;
    readonly definition: AgentDefinition;
};

/** {@link AgentProjectResolver.resolve} 所需 runtime 表面。 */
interface ResolveAgentForProjectRuntimePort extends AgentRunRuntimePort {
    readonly projects: ProjectService;
}

/** 项目域 Agent 解析入口集合。 */
export const AgentProjectResolver = {
    /**
   * 读取会话智能体配置并解析为运行时 Agent 定义。
   *
   * 不读取 `chat_project.agent_config_json`，统一走 session 级——用
   * `session.agentId` 去 registry 取 definition（两层解析：项目层定义
   * 优先于全局层同名身份）。registry 不存在该 agentId 时收
   * `Result.err(AGENT_REFERENCED_NOT_FOUND)`。
   *
   * @breaking `sessionId` 在 chat-session-detail-page 迭代由可选升为必填，
   * 所有调用点（core 内 `run-agent-turn.ts` + apps 多处）需同步透传。
   */
    async resolve(runtime: ResolveAgentForProjectRuntimePort, projectId: string, sessionId: string): Promise<Result<ResolvedAgentForProject, AppError>> {
        void runtime.projects;
        // 会话独立持有 agentId，去 registry 取 definition（两层解析）。
        const sessionConfig = await runtime.sessions.getSessionAgentConfig(sessionId);
        if (!sessionConfig.ok) return Result.err(sessionConfig.error);
        const agentId = sessionConfig.value.agentId;
        const definition = await runtime.agentRegistry.get(projectId, agentId);
        if (!definition.ok) {
            // registry.get 失败归一化为 AGENT_REFERENCED_NOT_FOUND（模板 error.agent.referenced_not_found），
            // 保留原始错误消息便于诊断。
            const detail = definition.error instanceof Error ? definition.error.message : String(definition.error);
            return Result.err(new AppError("AGENT_REFERENCED_NOT_FOUND", { agentId, detail }));
        }
        return Result.ok({ source: "session", agentId, definition: definition.value });
    },
} as const;
