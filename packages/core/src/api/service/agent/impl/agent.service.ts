/**
 * {@link AgentService} facade：薄转调内部行 agentManager 与 agentResolveManager。
 *
 * @module api/service/agent/impl/agent.service
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Agent, AgentLocation, AgentQueryParams } from "@/api/model/agent/agent.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { AgentService } from "../port/agent.port.js";

export class DefaultAgentService implements AgentService {
    private get manager() { return CoreContainer.get("agentManager"); }

    async queryByParams(params: AgentQueryParams): Promise<Result<Agent[], AppError>> {
        return this.manager.queryByParams(params);
    }

    async queryMergedByProjectId(projectId?: string): Promise<Result<Agent[], AppError>> {
        return this.manager.queryMergedByProjectId(projectId);
    }

    async queryAgentFromProject(projectId: string, agentId: string): Promise<Result<AgentDefinition | null, AppError>> {
        return this.manager.queryAgentFromProject(projectId, agentId);
    }

    async queryAgentFromGlobal(agentId: string): Promise<Result<AgentDefinition | null, AppError>> {
        return this.manager.queryAgentFromGlobal(agentId);
    }

    async insert(agent: Agent): Promise<Result<void, AppError>> {
        return this.manager.insert(agent);
    }

    async updateByParams(location: AgentLocation, agent: Agent): Promise<Result<void, AppError>> {
        return this.manager.updateByParams(location, agent);
    }

    async deleteByParams(location: AgentLocation): Promise<Result<void, AppError>> {
        return this.manager.deleteByParams(location);
    }

}
