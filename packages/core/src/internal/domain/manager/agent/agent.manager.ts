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
import { Agent, type AgentLayer, type AgentLocation, type AgentQueryParams } from "@/api/model/agent/agent.js";
import { AgentDefault } from "@/api/model/agent/agent-default.js";
import { AgentPaths } from "@/api/model/agent/agent-paths.js";
import { AgentText } from "@/api/model/agent/agent-text.js";
import type { AgentDefinition, AgentMode } from "@/api/model/agent/agent-definition.js";
import { GENERAL_AGENT_ID } from "@/api/model/agent/general-agent.js";
import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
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
        if (!global.ok) return Result.err(global.error);
        if (!project.ok) return Result.err(project.error);
        const validName = (agent: Agent): string | null => (agent.valid && agent.definition != null ? agent.definition.name.trim() : null);
        const globalNames = new Set(global.value.map((agent) => validName(agent)).filter((name): name is string => name != null));
        const projectNames = new Set(project.value.map((agent) => validName(agent)).filter((name): name is string => name != null));
        const projectEntries = project.value.map((agent) => {
            const name = validName(agent);
            return name != null && globalNames.has(name) ? agent.with({ overridden: true }) : agent;
        });
        const merged = [
            ...global.value.filter((agent) => {
                const name = validName(agent);
                return name == null || !projectNames.has(name);
            }),
            ...projectEntries,
        ];
        const isGeneral = (agent: Agent): boolean => agent.valid && agent.id === GENERAL_AGENT_ID;
        const sorted = [...merged].sort((a, b) => {
            if (a.id !== b.id) return a.id < b.id ? -1 : 1;
            if (a.layer !== b.layer) return a.layer === "global" ? -1 : 1;
            return 0;
        });
        return Result.ok([...sorted.filter(isGeneral), ...sorted.filter((agent) => !isGeneral(agent))]);
    }

    /** 取某项目视角的单条有效定义：项目层优先、未命中或 invalid 回落全局；都没有报 AGENT_NOT_FOUND。 */
    async getByProjectId(projectId: string | undefined, agentId: string): Promise<Result<AgentDefinition, AppError>> {
        if (projectId != null && projectId.length > 0) {
            const project = await this.agentRepository.queryByParams({ layer: "project", projectId, id: agentId });
            if (!project.ok) return Result.err(project.error);
            const hit = project.value[0];
            // nm-style: keep-branch — 项目层命中有效定义即返回，未命中回落全局层为主流程。
            if (hit != null && hit.valid && hit.definition != null) return Result.ok(hit.definition);
        }
        const global = await this.agentRepository.queryByParams({ layer: "global", id: agentId });
        if (!global.ok) return Result.err(global.error);
        const hit = global.value[0];
        // nm-style: keep-branch — 全局层最终回落：有效命中返回定义，否则报 AGENT_NOT_FOUND。
        if (hit != null && hit.valid && hit.definition != null) {
            return Result.ok(hit.definition);
        }
        return Result.err(new AppError("AGENT_NOT_FOUND", { detail: `agent not found: ${agentId}`, agentId }));
    }

    /** 新建定义：校验、同层展示名查重、序列化 YAML 并落盘，随后记一版。 */
    async insert(agent: Agent): Promise<Result<void, AppError>> {
        const prepared = await this.prepareForWrite(agent.layer, agent.projectId ?? undefined, agent.id, agent.definition);
        if (!prepared.ok) return Result.err(prepared.error);
        const path = AgentPaths.file(agent.layer, agent.projectId, agent.id);
        return this.transactional(async (self) => {
            const written = await self.vfsManager.write(path, prepared.value);
            if (!written.ok) return Result.err(written.error);
            const recorded = await self.vfsVersionManager.record([path], "user", "valid");
            return recorded.ok ? Result.ok(undefined) : Result.err(recorded.error);
        });
    }

    /** 整篇替换定义：校验、同层展示名查重、序列化 YAML 并更新正文，随后记一版。 */
    async updateByParams(location: AgentLocation, agent: Agent): Promise<Result<void, AppError>> {
        const prepared = await this.prepareForWrite(location.layer, location.projectId, location.id, agent.definition);
        if (!prepared.ok) return Result.err(prepared.error);
        const path = AgentPaths.file(location.layer, location.projectId, location.id);
        return this.transactional(async (self) => {
            const updated = await self.agentRepository.updateByParams({ layer: location.layer, projectId: location.projectId, id: location.id, source: prepared.value });
            if (!updated.ok) return Result.err(updated.error);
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
        if (!found.ok) return Result.err(found.error);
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
        if (!removed.ok) return Result.err(removed.error);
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

    /** 新建空白 Agent：默认模板 + `agentN` 起名去重 + 可选 mode，落盘为新条目。 */
    async createBlank(params: { mode?: AgentMode } = {}): Promise<Result<{ agentId: string; definition: AgentDefinition }, AppError>> {
        const agentId = `agent-${Date.now()}`;
        const listed = await this.queryMergedByProjectId(undefined);
        if (!listed.ok) return Result.err(listed.error);
        const used = new Set<string>();
        for (const entry of listed.value) {
            const name = entry.valid && entry.definition != null ? entry.definition.name : entry.id;
            const trimmed = name.trim();
            if (trimmed.length > 0) used.add(trimmed);
        }
        let n = 1;
        while (used.has(`agent${n}`)) {
            n += 1;
        }
        const name = `agent${n}`;
        const definition: AgentDefinition = {
            ...AgentDefault.build(name),
            ...(params.mode != null ? { mode: params.mode } : {}),
        };
        const saved = await this.insert(new Agent(agentId, "global", null, 0, "", Result.ok(definition)));
        if (!saved.ok) return Result.err(saved.error);
        return Result.ok({ agentId, definition });
    }

    /** 写前统一门禁：补默认 prompts → 定义校验（含内置工具名单）→ 同层展示名查重 → 序列化 YAML。 */
    private async prepareForWrite(layer: AgentLayer, projectId: string | undefined, id: string, definition: AgentDefinition | null): Promise<Result<string, AppError>> {
        // nm-style: keep-branch — 缺少定义无法序列化，入参防御提前返回，后续归一化 / 校验 / 查重为主流程。
        if (definition == null) {
            return Result.err(new AppError("AGENT_INVALID_SCHEMA", { detail: "agent definition is missing" }));
        }
        const prompts = definition.prompts as AgentPromptLayout | undefined;
        let defaulted = definition;
        if (prompts === undefined) {
            defaulted = { ...definition, prompts: { persist: [], dynamic: [] } };
        } else if (prompts != null && typeof prompts === "object" && !Array.isArray(prompts)) {
            const persist = prompts.persist as AgentPromptLayout["persist"] | undefined;
            const dynamic = prompts.dynamic as AgentPromptLayout["dynamic"] | undefined;
            if (persist == null || dynamic == null) {
                defaulted = { ...definition, prompts: { ...prompts, ...(persist == null ? { persist: [] } : {}), ...(dynamic == null ? { dynamic: [] } : {}) } };
            }
        }
        const validation = await AgentDefinitionValidator.validate(defaulted, new Set(BuiltinTools.names()));
        if (!validation.ok) {
            return Result.err(validation.error);
        }
        const trimmedName = defaulted.name.trim();
        const peers = await this.agentRepository.queryByParams({ layer, projectId });
        if (!peers.ok) {
            return Result.err(peers.error);
        }
        for (const peer of peers.value) {
            if (!peer.valid || peer.id === id || peer.definition == null) {
                continue;
            }
            if (peer.definition.name.trim() === trimmedName) {
                return Result.err(new AppError("AGENT_DUPLICATE_NAME", { descriptor: { key: "error.agent.duplicate_name" } }));
            }
        }
        const normalized: AgentDefinition = { ...defaulted, name: trimmedName };
        return AgentText.from(new Agent(id, layer, projectId ?? null, 0, "", Result.ok(normalized)));
    }
}
