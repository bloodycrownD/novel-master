/**
 * 智能体管理器：固定 agent 定义根下的查询、两层合并、新建、整篇替换与删除。
 *
 * 写回一律是整篇替换：调用方交来 `Agent` 实体，经校验与 `AgentText` 转成 YAML，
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
import { GENERAL_AGENT_ID } from "@/api/model/agent/general-agent.js";
import { AgentDefinitionValidator } from "@/internal/domain/component/agent/agent-definition-validator.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { BuiltinTools } from "@/internal/domain/manager/tool/core/register-builtin-tools.manager.js";

export class AgentManager extends BaseManager {
    protected readonly row = "agentManager";

    private get agentRepository() { return this.container.get("agentRepository"); }
    private get vfsManager() { return this.container.get("vfsManager"); }
    private get vfsVersionManager() { return this.container.get("vfsVersionManager"); }
    private get state() { return this.container.get("persistentStateService"); }

    /** 按条件查某层 Agent 实体（不合并；project 层缺 projectId 收空清单）。 */
    async queryByParams(params: AgentQueryParams): Promise<Result<Agent[], AppError>> {
        return this.agentRepository.queryByParams(params);
    }

    /** 项目视角合并清单：项目层按展示名覆盖全局层，valid general 排首位，其余按 id 排序。 */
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
            merged.set(this.mergeKeyOf(agent), agent);
        }
        for (const agent of project.value) {
            const key = this.mergeKeyOf(agent);
            merged.set(key, merged.has(key) ? agent.with({ overridden: true }) : agent);
        }
        const entries = [...merged.values()];
        entries.sort((a, b) => Number(this.isGeneral(b)) - Number(this.isGeneral(a)) || a.id.localeCompare(b.id));
        return Result.ok(entries);
    }

    /** 只查项目层的单条有效定义：未命中或定义无效一律 AGENT_NOT_FOUND，不回落全局。 */
    async getFromProject(projectId: string, agentId: string): Promise<Result<AgentDefinition, AppError>> {
        const found = await this.agentRepository.queryByParams({ layer: "project", projectId, id: agentId });
        if (!found.ok) {
            return Result.err(found.error);
        }
        return this.validDefinitionOf(found.value[0], agentId);
    }

    /** 只查全局层的单条有效定义：未命中或定义无效一律 AGENT_NOT_FOUND。 */
    async getFromGlobal(agentId: string): Promise<Result<AgentDefinition, AppError>> {
        const found = await this.agentRepository.queryByParams({ layer: "global", id: agentId });
        if (!found.ok) {
            return Result.err(found.error);
        }
        return this.validDefinitionOf(found.value[0], agentId);
    }

    /** 新建定义：校验、同层展示名查重、序列化 YAML 并落盘，随后记一版。 */
    async insert(agent: Agent): Promise<Result<void, AppError>> {
        const prepared = await this.prepareForWrite(agent);
        if (!prepared.ok) {
            return Result.err(prepared.error);
        }
        const path = AgentPaths.file(agent.layer, agent.projectId, agent.id);
        return this.transactional(async (self) => {
            const written = await self.vfsManager.write(path, prepared.value);
            if (!written.ok) {
                return Result.err(written.error);
            }
            const recorded = await self.vfsVersionManager.record([path], "user", "valid");
            return recorded.ok ? Result.ok(undefined) : Result.err(recorded.error);
        });
    }

    /** 整篇替换定义：校验、同层展示名查重、序列化 YAML 并更新正文，随后记一版。 */
    async updateByParams(location: AgentLocation, agent: Agent): Promise<Result<void, AppError>> {
        const prepared = await this.prepareForWrite(agent);
        if (!prepared.ok) {
            return Result.err(prepared.error);
        }
        const path = AgentPaths.file(location.layer, location.projectId, location.id);
        return this.transactional(async (self) => {
            const updated = await self.agentRepository.updateByParams({ layer: location.layer, projectId: location.projectId, id: location.id, source: prepared.value });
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

    /** 删除定义：不存在报 AGENT_NOT_FOUND；valid 的 general 拒删；删到当前 agent 指针则重置。 */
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
        if (this.state) {
            const current = await this.state.getCurrentAgentId();
            if (current.ok && current.value === location.id) {
                const reset = await this.state.resetCurrentAgentId();
                if (!reset.ok) {
                    return Result.err(reset.error);
                }
            }
        }
        return Result.ok(undefined);
    }

    /** 有效条目取定义，其余（不存在 / 文件损坏）归一 AGENT_NOT_FOUND。 */
    private validDefinitionOf(agent: Agent | undefined, agentId: string): Result<AgentDefinition, AppError> {
        if (agent == null || !agent.valid || agent.definition == null) {
            return Result.err(new AppError("AGENT_NOT_FOUND", { detail: `agent not found: ${agentId}`, agentId }));
        }
        return Result.ok(agent.definition);
    }

    /** 合并键：有效条目取 trim 后的展示名，无效条目按「层 + 编号」各占一格、不参与覆盖。 */
    private mergeKeyOf(agent: Agent): string {
        return agent.valid && agent.definition != null ? agent.definition.name.trim() : `#${agent.layer}:${agent.id}`;
    }

    /** 是否排在合并清单首位的 valid general。 */
    private isGeneral(agent: Agent): boolean {
        return agent.valid && agent.id === GENERAL_AGENT_ID;
    }

    /** 写前门禁：定义校验（含内置工具名单）→ 同层展示名查重 → 序列化 YAML。 */
    private async prepareForWrite(agent: Agent): Promise<Result<string, AppError>> {
        // nm-style: keep-branch — 缺少定义无法序列化，入参防御提前返回，后续校验 / 查重为主流程。
        if (agent.definition == null) {
            return Result.err(new AppError("AGENT_INVALID_SCHEMA", { detail: "agent definition is missing" }));
        }
        const validation = await AgentDefinitionValidator.validate(agent.definition, new Set(BuiltinTools.names()));
        if (!validation.ok) {
            return Result.err(validation.error);
        }
        const peers = await this.agentRepository.queryByParams({ layer: agent.layer, projectId: agent.projectId ?? undefined });
        if (!peers.ok) {
            return Result.err(peers.error);
        }
        const name = agent.definition.name.trim();
        for (const peer of peers.value) {
            if (!peer.valid || peer.id === agent.id || peer.definition == null) {
                continue;
            }
            if (peer.definition.name.trim() === name) {
                return Result.err(new AppError("AGENT_DUPLICATE_NAME", { descriptor: { key: "error.agent.duplicate_name" } }));
            }
        }
        return AgentText.from(agent);
    }
}
