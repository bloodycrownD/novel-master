/**
 * AgentService 能力契约：定义文件查询、两层合并、新建 / 整篇更新 / 删除、
 * 空白模板创建与会话元信息解析。
 *
 * @module api/service/agent/port/agent.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Agent, AgentLocation, AgentQueryParams } from "@/api/model/agent/agent.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import type { SessionAgentMeta } from "@/api/model/agent/session-agent-meta.js";

export interface AgentService {
    /** 按条件查询某层 Agent 实体（不合并；project 层缺 projectId 收空清单）。 */
    queryByParams(params: AgentQueryParams): Promise<Result<Agent[], AppError>>;

    /** 项目视角合并清单（项目层按展示名覆盖全局层、valid general 首位、其余按 id 排序）。 */
    queryMergedByProjectId(projectId?: string): Promise<Result<Agent[], AppError>>;

    /** 只查项目层的单条有效定义（不回落全局；不存在报 AGENT_NOT_FOUND）。 */
    getFromProject(projectId: string, agentId: string): Promise<Result<AgentDefinition, AppError>>;

    /** 只查全局层的单条有效定义（不存在报 AGENT_NOT_FOUND）。 */
    getFromGlobal(agentId: string): Promise<Result<AgentDefinition, AppError>>;

    /** 新建 Agent 定义（校验 + 同层展示名查重 + 序列化落盘 + 记版本）。 */
    insert(agent: Agent): Promise<Result<void, AppError>>;

    /** 整篇替换 Agent 定义（校验 + 同层展示名查重 + 更新正文 + 记版本）。 */
    updateByParams(location: AgentLocation, agent: Agent): Promise<Result<void, AppError>>;

    /** 删除定义（不存在报 AGENT_NOT_FOUND；valid general 拒删；删除当前 agent 时重置指针）。 */
    deleteByParams(location: AgentLocation): Promise<Result<void, AppError>>;

    /** 解析会话 agent 元信息（resolve 已知失败归一 `source: "none"`）。 */
    resolveSessionAgentMeta(params: { projectId: string; sessionId: string }): Promise<Result<SessionAgentMeta, AppError>>;
}
