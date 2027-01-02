/**
 * 智能体管理器：固定 agent 定义根下的查询、两层合并、新建、整篇替换与删除。
 *
 * 写回一律是整篇替换：调用方交来 `Agent` 实体，经 `AgentText` 转成 YAML，
 * 由 `AgentRepository` 更新正文内容寻址，再经 `vfsVersionManager.record` 记一版。
 *
 * @module domain/manager/agent/agent.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Agent, type AgentLocation, type AgentQueryParams } from "@/api/model/agent/agent.js";
import { AgentPaths } from "@/api/model/agent/agent-paths.js";
import { AgentText } from "@/api/model/agent/agent-text.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import { AgentDefinitionValidator } from "@/internal/domain/component/agent/agent-definition-validator.js";
import { GENERAL_AGENT_ID } from "@/api/model/agent/general-agent.js";
import type { Session } from "@/api/model/session/session.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { BUILTIN_TOOL_NAMES } from "@/internal/domain/model/tool/tool.js";

export class AgentManager extends BaseManager {
    protected readonly row = "agentManager";

    private get agentRepository() { return this.container.get("agentRepository"); }
    private get vfsManager() { return this.container.get("vfsManager"); }
    private get vfsVersionManager() { return this.container.get("vfsVersionManager"); }

    /** 按条件查某层 Agent 实体（不合并；project 层缺 projectId 收空清单）。 */
    async queryByParams(params: AgentQueryParams): Promise<Result<Agent[], AppError>> {
        return this.agentRepository.queryByParams(params);
    }

    /** 项目视角合并清单：项目层按展示名覆盖全局层，按 id 排序。 */
    async queryMergedByProjectId(projectId?: string): Promise<Result<Agent[], AppError>> {
        const [global, project] = await Promise.all([
            this.agentRepository.queryByParams({ layer: "global" }),
            this.agentRepository.queryByParams({ layer: "project", projectId }),
        ]);
        if (!global.ok) {
            return Result.err(global.error);
        }
        if (!project.ok) {
            return Result.err(project.error);
        }
        // 先放全局再放项目：键相同的条目项目层后写覆盖全局层。
        const merged = new Map<string, Agent>();
        for (const agent of global.value) {
            merged.set(agent.mergeKey(), agent);
        }
        for (const agent of project.value) {
            const key = agent.mergeKey();
            merged.set(key, merged.has(key) ? agent.with({ overridden: true }) : agent);
        }
        return Result.ok([...merged.values()].sort((a, b) => a.id.localeCompare(b.id)));
    }


    /** 项目视角的单条定义，必须存在：项目层有就用项目层的，没有再看全局层；两层都没有沿 `AGENT_NOT_FOUND` 回传。 */
    async queryMergedById(projectId: string | undefined, agentId: string): Promise<Result<AgentDefinition, AppError>> {
        const project = await this.queryAgentFromProject(projectId ?? "", agentId);
        const found = !project.ok || project.value != null ? project : await this.queryAgentFromGlobal(agentId);
        if (!found.ok) {
            return Result.err(found.error);
        }
        if (found.value == null) {
            return Result.err(new AppError("AGENT_NOT_FOUND", { detail: `agent not found: ${agentId}`, agentId }));
        }
        return Result.ok(found.value);
    }

    /** 按会话上绑定的智能体解析合并后的定义；没配智能体按未配置报 CHAT_NOT_FOUND。 */
    async queryDefinitionBySession(session: Session): Promise<Result<AgentDefinition, AppError>> {
        if (session.agentId == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not configured: ${session.id}`, kind: "session", id: session.id }));
        }
        return this.queryMergedById(session.projectId, session.agentId);
    }

    /** 只查项目层的单条有效定义：没有（或定义无效）返回 null，不回落全局层。 */
    async queryAgentFromProject(projectId: string, agentId: string): Promise<Result<AgentDefinition | null, AppError>> {
        const found = await this.agentRepository.queryByParams({ layer: "project", projectId, id: agentId });
        if (!found.ok) {
            return Result.err(found.error);
        }
        const agent = found.value[0];
        return agent != null && agent.valid && agent.definition != null ? Result.ok(agent.definition) : Result.ok(null);
    }

    /** 只查全局层的单条有效定义：没有（或定义无效）返回 null。 */
    async queryAgentFromGlobal(agentId: string): Promise<Result<AgentDefinition | null, AppError>> {
        const found = await this.agentRepository.queryByParams({ layer: "global", id: agentId });
        if (!found.ok) {
            return Result.err(found.error);
        }
        const agent = found.value[0];
        return agent != null && agent.valid && agent.definition != null ? Result.ok(agent.definition) : Result.ok(null);
    }

    /** 新建定义：位置已被占用报 AGENT_DUPLICATE_NAME；序列化 YAML 并落盘，随后记一版。 */
    async insert(agent: Agent): Promise<Result<void, AppError>> {
        // 写入门禁：定义形状、提示词布局与工具策略名单在落盘前校验，运行期不再复查。
        // nm-style: keep-branch — 写入口的前置检查：其后是整个写流程，倒挂没有意义，主体保持平铺。
        if (agent.definition == null) {
            return Result.err(new AppError("AGENT_INVALID_SCHEMA", { detail: agent.invalidReason ?? "agent definition is invalid" }));
        }
        const validated = await AgentDefinitionValidator.validate(agent.definition, new Set(BUILTIN_TOOL_NAMES));
        if (!validated.ok) {
            return Result.err(validated.error);
        }
        const text = AgentText.from(agent);
        if (!text.ok) {
            return Result.err(text.error);
        }
        const existing = await this.agentRepository.queryByParams({ layer: agent.layer, projectId: agent.projectId ?? undefined, id: agent.id });
        if (!existing.ok) {
            return Result.err(existing.error);
        }
        if (existing.value.length > 0) {
            return Result.err(new AppError("AGENT_DUPLICATE_NAME", { descriptor: { key: "error.agent.duplicate_name" } }));
        }
        const path = AgentPaths.file(agent.layer, agent.projectId, agent.id);
        return this.transactional(async (self) => {
            const written = await self.vfsManager.write(path, text.value);
            if (!written.ok) {
                return Result.err(written.error);
            }
            const recorded = await self.vfsVersionManager.record([path], "user", "valid");
            return recorded.ok ? Result.ok(undefined) : Result.err(recorded.error);
        });
    }

    /** 整篇替换定义：序列化 YAML 并更新正文，随后记一版。 */
    async updateByParams(location: AgentLocation, agent: Agent): Promise<Result<void, AppError>> {
        // nm-style: keep-branch — 写入口的前置检查：其后是整个写流程，倒挂没有意义，主体保持平铺。
        if (agent.definition == null) {
            return Result.err(new AppError("AGENT_INVALID_SCHEMA", { detail: agent.invalidReason ?? "agent definition is invalid" }));
        }
        const validated = await AgentDefinitionValidator.validate(agent.definition, new Set(BUILTIN_TOOL_NAMES));
        if (!validated.ok) {
            return Result.err(validated.error);
        }
        const text = AgentText.from(agent);
        if (!text.ok) {
            return Result.err(text.error);
        }
        const path = AgentPaths.file(location.layer, location.projectId, location.id);
        return this.transactional(async (self) => {
            const updated = await self.agentRepository.updateByParams({ layer: location.layer, projectId: location.projectId, id: location.id, source: text.value });
            if (!updated.ok) {
                return Result.err(updated.error);
            }
            // nm-style: keep-branch — 更新未命中既有文件即报不存在，命中后记录版本为主流程。
            if (updated.value === 0) {
                return Result.err(new AppError("AGENT_NOT_FOUND", { detail: `agent not found: ${location.id}`, agentId: location.id }));
            }
            const recorded = await self.vfsVersionManager.record([path], "user", "valid");
            return recorded.ok ? Result.ok(undefined) : Result.err(recorded.error);
        });
    }

    /** 删除定义：不存在报 AGENT_NOT_FOUND；valid 的 general 拒删。 */
    async deleteByParams(location: AgentLocation): Promise<Result<void, AppError>> {
        const found = await this.agentRepository.queryByParams({ layer: location.layer, projectId: location.projectId, id: location.id });
        if (!found.ok) {
            return Result.err(found.error);
        }
        const agent = found.value[0];
        // nm-style: keep-branch — 条目不存在时直接报 AGENT_NOT_FOUND，后续删除与指针重置为主流程。
        if (agent == null) {
            return Result.err(new AppError("AGENT_NOT_FOUND", { detail: `agent not found: ${location.id}`, agentId: location.id }));
        }
        // nm-style: keep-branch — valid general 拒删门在删除前短路，坏文件与普通条目继续删除。
        if (location.id === GENERAL_AGENT_ID && agent.valid) {
            return Result.err(new AppError("AGENT_INVALID_SCHEMA", { descriptor: { key: "error.agent.invalid_schema.builtin_not_deletable", params: { name: GENERAL_AGENT_ID } } }));
        }
        const removed = await this.vfsManager.rm(AgentPaths.file(location.layer, location.projectId, location.id));
        if (!removed.ok) {
            return Result.err(removed.error);
        }
        return Result.ok(undefined);
    }
}
