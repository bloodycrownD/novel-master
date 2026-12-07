/**
 * Default {@link AgentRegistryService} implementation（变更点 4：两层合并、general 规则进 manager/agent）。
 *
 * 两层合并与 general 规则的单一归属（变更点 31 / §3.4）：清单 =
 * 全局 ∪ 项目层文件，项目层条目按展示名覆盖全局层（判据 = 文件内 name
 * 展示名相同，同技能域覆盖同构）；`general` 固定排在 listAgentIds 首位
 * （空值回落目标）；registry.delete 只拒删 valid 的 general（invalid 可删，
 * 启动重种兜回）。三处虚拟 general 分支（list 合并 / upsert 拒同名 /
 * delete raw wire 拒删）随文件化拆除——general 是真实文件，不再有虚拟形态。
 *
 * @module domain/manager/agent/agent-registry.service
 */

import { AppError } from "@/internal/errors/app-error.js";
import { Result } from "@/internal/errors/either.js";
import { AgentYamlCodec } from "@/internal/domain/component/agent/agent-yaml-codec.js";
import type { AgentDefinition, AgentDefinitionPatch } from "@/internal/domain/model/agent/agent-definition.js";
import { Json } from "@/internal/common/json.js";
import type { AgentDefinitionEntry, AgentDefinitionLayer, AgentDefinitionRepository } from "@/internal/domain/repo/agent/port/agent-definition.port.js";
import { AgentDefinitionValidator } from "@/internal/domain/component/agent/validate-agent-definition.js";
import type { ValidateAgentDefinitionOptions } from "@/internal/domain/component/agent/validate-agent-definition.js";
import type { PersistentState } from "@/internal/domain/repo/persistent-state/port/persistent-state.port.js";
import { GENERAL_AGENT_ID } from "@/internal/domain/model/agent/general-agent.js";
import type { AgentRegistryService } from "../port.js";
import type { AgentPromptLayout } from "@/internal/domain/model/prompt/agent-prompt-layout.js";

interface DefaultAgentRegistryServiceDeps {
    readonly repository: AgentDefinitionRepository;
    /** 注入时，删除当前 Agent 会清空工作区指针。 */
    readonly state?: PersistentState;
}

/**
 * prompts 缺省补空布局：除 name 外所有字段均有默认值，prompts 一族
 *（含 persist / dynamic 数组）缺省时补 `[]`，让 `{name}` 成为最小合法
 * create（与内置 general 的空 persist/dynamic 同构）。非对象形状
 *（字符串 / 数字 / 数组、显式 null）不兜底——原样返回 def，直接交
 * AgentDefinitionValidator.validate 报 INVALID_SCHEMA，禁止静默洗白后落盘空布局。
 */
// nm-style: keep-local — prompts 缺省补空布局是 create 前独立的四段形状归一化（undefined/null/对象/半缺省），内联会让 upsert 同时承担归一化与校验。
function withDefaultPromptLayouts(def: AgentDefinition): AgentDefinition {
    const prompts = def.prompts as AgentPromptLayout | undefined;
    // 仅 undefined（真缺省）补空布局；null 与非对象形状（字符串 / 数字 /
    // 数组）都是显式脏输入，原样透传给校验层拒绝，不在此兜底。
    if (prompts === undefined) {
        return { ...def, prompts: { persist: [], dynamic: [] } };
    }
    if (
        prompts === null ||
        typeof prompts !== "object" ||
        Array.isArray(prompts)
    ) {
        return def;
    }
    const persist = prompts.persist as AgentPromptLayout["persist"] | undefined;
    const dynamic = prompts.dynamic as AgentPromptLayout["dynamic"] | undefined;
    if (persist == null || dynamic == null) {
        return {
            ...def,
            prompts: {
                ...prompts,
                ...(persist == null ? { persist: [] } : {}),
                ...(dynamic == null ? { dynamic: [] } : {}),
            },
        };
    }
    return def;
}

export class DefaultAgentRegistryService implements AgentRegistryService {
    constructor(private readonly deps: DefaultAgentRegistryServiceDeps) {}

    async listAgentIds(projectId: string): Promise<readonly string[]> {
        const ids: string[] = [];
        let hasGeneral = false;
        for (const entry of await this.list(projectId)) {
            if (entry.kind !== "valid") continue;
            // invalid 的 general 不进候选（空值回落跳过它退到下一个真实 agent）。
            if (entry.fileName === GENERAL_AGENT_ID) hasGeneral = true;
            ids.push(entry.fileName);
        }
        // general 固定首位（空值回落目标；缺失时首轮即被启动重种补回）。
        return hasGeneral ? [GENERAL_AGENT_ID, ...ids.filter((id) => id !== GENERAL_AGENT_ID)] : ids;
    }

    async list(projectId: string): Promise<readonly AgentDefinitionEntry[]> {
        const [globalEntries, projectEntries] = await Promise.all([
            this.deps.repository.listEntries("global"),
            this.deps.repository.listEntries("project", projectId),
        ]);
        // 项目层按展示名覆盖全局层：被覆盖的全局条目不进清单（不参与展示名
        // 匹配与 task 候选，T-AG1）。invalid 条目无可靠展示名，不参与覆盖、原样保留。
        const projectNames = new Set(projectEntries.filter((e) => e.kind === "valid").map((e) => e.def.name.trim()));
        const merged = [
            ...globalEntries.filter((e) => !(e.kind === "valid" && projectNames.has(e.def.name.trim()))),
            ...projectEntries,
        ];
        // valid general 提到首位（管理页/候选的稳定次序），其余按文件名排序。
        const isGeneral = (e: AgentDefinitionEntry): boolean => e.kind === "valid" && e.fileName === GENERAL_AGENT_ID;
        return [...merged.filter(isGeneral), ...merged.filter((e) => !isGeneral(e)).sort((a, b) => {
            if (a.fileName !== b.fileName) return a.fileName < b.fileName ? -1 : 1;
            if (a.layer !== b.layer) return a.layer === "global" ? -1 : 1;
            return 0;
        })];
    }

    async getRawWire(agentId: string): Promise<unknown | null> {
        return this.deps.repository.getRawWireAt("global", undefined, agentId);
    }

    async get(projectId: string, agentId: string): Promise<Result<AgentDefinition, AppError>> {
        // 项目层优先，未命中或 invalid 回落全局层（两层解析恢复，resolve-agent-for-project 消费）。
        const def = (await this.deps.repository.getValid("project", projectId, agentId)) ?? (await this.deps.repository.getValid("global", undefined, agentId));
        if (def == null) {
            return Result.err(new AppError("AGENT_NOT_FOUND", {detail: `agent not found: ${agentId}`, agentId}));
        }
        return Result.ok(def);
    }

    async upsert(agentId: string, def: AgentDefinition, options: ValidateAgentDefinitionOptions = {}): Promise<Result<void, AppError>> {
        const defaulted = withDefaultPromptLayouts(def);
        const validation = await AgentDefinitionValidator.validate(defaulted, options);
        if (!validation.ok) return validation;
        const trimmedName = defaulted.name.trim();
        if (trimmedName.length === 0) {
            return Result.err(new AppError("AGENT_INVALID_SCHEMA", {detail: "agent name must not be empty"}));
        }
        // 撞名校验（同层口径）：全局层内其他 valid 文件同展示名即拒；项目层
        // 文件经文件工具直写、可绕过本门，运行时歧义由 task 查找兜底（§3.4）。
        for (const entry of await this.deps.repository.listEntries("global")) {
            if (entry.kind !== "valid" || entry.fileName === agentId) continue;
            if (entry.def.name.trim() === trimmedName) {
                return Result.err(new AppError("AGENT_DUPLICATE_NAME", {descriptor: {key: "error.agent.duplicate_name"}}));
            }
        }
        const yaml = AgentYamlCodec.encode({...defaulted, name: trimmedName});
        if (!yaml.ok) return Result.err(yaml.error);
        const saved = await this.deps.repository.writeGlobal(agentId, yaml.value);
        if (!saved.ok) return Result.err(saved.error);
        return Result.ok(undefined);
    }

    async update(agentId: string, patch: AgentDefinitionPatch, options: ValidateAgentDefinitionOptions = {}): Promise<Result<AgentDefinition, AppError>> {
        const current = await this.deps.repository.getValid("global", undefined, agentId);
        if (current == null) {
            return Result.err(new AppError("AGENT_NOT_FOUND", {detail: `agent not found: ${agentId}`, agentId}));
        }
        const merged = Json.mergePatch(current, patch);
        const saved = await this.upsert(agentId, merged, options);
        if (!saved.ok) return Result.err(saved.error);
        return Result.ok(merged);
    }

    async delete(agentId: string, projectId?: string): Promise<Result<void, AppError>> {
        const layer: AgentDefinitionLayer = projectId != null ? "project" : "global";
        if (!(await this.deps.repository.existsAt(layer, projectId, agentId))) {
            return Result.err(new AppError("AGENT_NOT_FOUND", {detail: `agent not found: ${agentId}`, agentId}));
        }
        // 不可删门精确口径：valid 的 general 拒删（回落基线）；坏文件可删
        // （管理页修复路径），fs rm 直删不经过本门——三者都由启动重种兜回。
        const valid = await this.deps.repository.getValid(layer, projectId, agentId);
        if (agentId === GENERAL_AGENT_ID && valid != null) {
            return Result.err(new AppError("AGENT_INVALID_SCHEMA", {descriptor: {key: "error.agent.invalid_schema.builtin_not_deletable", params: {name: GENERAL_AGENT_ID}}}));
        }
        const removed = await this.deps.repository.deleteAt(layer, projectId, agentId);
        if (!removed.ok) return Result.err(removed.error);
        if (this.deps.state) {
            const current = await this.deps.state.getCurrentAgentId();
            if (current.ok && current.value === agentId) {
                await this.deps.state.resetCurrentAgentId();
            }
        }
        return Result.ok(undefined);
    }
}
