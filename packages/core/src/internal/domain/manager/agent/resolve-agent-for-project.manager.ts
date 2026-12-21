/**
 * 按项目 + 会话解析运行时 Agent 定义。
 *
 * 两层解析：定义文件全局与项目两层存放，agentManager.getByProjectId
 * 按 projectId 做项目层优先回落全局的解析。会话始终独立持有 agentId；
 * session.agentId 不存在时收 `Result.err(AGENT_REFERENCED_NOT_FOUND)`。
 *
 * @module domain/manager/agent/resolve-agent-for-project
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { type AgentRunDeps } from "@/internal/domain/manager/agent/agent-run-shared.manager.js";

/**
 * 项目域 Agent 解析结果；runner 仅消费 definition。
 */
export type ResolvedAgentForProject = {
    readonly source: "session";
    readonly agentId: string;
    readonly definition: AgentDefinition;
};

/**
 * 项目域 Agent 解析入口集合（原 AgentProjectResolver 对象字面量补成类，登记内部行
 * agentProjectResolver）：依赖构造参数改取值属性（对象装配拍板②）——sessions /
 * agentManager 切片在用的时候才取，无内存状态，与原单例语义一致。
 */
export class AgentProjectResolver {
    /** 会话级智能体配置读口切片（sessions 行）。 */
    private get sessions(): Pick<AgentRunDeps, "sessions">["sessions"] { return CoreContainer.get("sessionRuntimeService"); }

    /** 两层清单窄切片（agentManager 行：getByProjectId 按项目层优先回落全局）。 */
    private get agentManager(): Pick<AgentRunDeps, "agentManager">["agentManager"] { return CoreContainer.get("agentManager"); }

    /**
   * 读取会话智能体配置并解析为运行时 Agent 定义。
   *
   * 不读取 `chat_project.agent_config_json`，统一走 session 级——用
   * `session.agentId` 去 registry 取 definition（两层解析：项目层定义
   * 优先于全局层同名身份）。registry 不存在该 agentId 时收
   * `Result.err(AGENT_REFERENCED_NOT_FOUND)`。
   *
   * @breaking `sessionId` 必填，
   * 所有调用点（core 内 `run-agent-turn.ts` + apps 多处）需同步透传。
   */
    async resolve(projectId: string, sessionId: string): Promise<Result<ResolvedAgentForProject, AppError>> {
        // 会话独立持有 agentId，去 registry 取 definition（两层解析）。
        const sessionConfig = await this.sessions.getSessionAgentConfig(sessionId);
        if (!sessionConfig.ok) { return Result.err(sessionConfig.error); }
        const agentId = sessionConfig.value.agentId;
        const definition = await this.agentManager.getByProjectId(projectId, agentId);
        if (!definition.ok) {
            // registry.get 失败归一化为 AGENT_REFERENCED_NOT_FOUND（模板 error.agent.referenced_not_found），
            // 保留原始错误消息便于诊断。
            const detail = definition.error instanceof Error ? definition.error.message : String(definition.error);
            return Result.err(new AppError("AGENT_REFERENCED_NOT_FOUND", { agentId, detail }));
        }
        return Result.ok({ source: "session", agentId, definition: definition.value });
    }
}
