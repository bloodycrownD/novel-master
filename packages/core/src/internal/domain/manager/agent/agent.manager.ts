/**
 * 智能体管理器：固定 agent 定义根下的查询、两层合并、新建、整篇替换与删除；
 * 以及一个定义在一次运行里能用的工具名单（含 MCP 占位展开）。
 *
 * 写回一律是整篇替换：调用方交来 `Agent` 实体，经 `AgentText` 转成 YAML，
 * 由 `AgentRepository` 更新正文内容寻址，再经 `vfsVersionManager.record` 记一版。
 *
 * @module domain/manager/agent/agent.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { WEBSITE_TOOL_NAME } from "@/api/model/website/website-site.js";
import { Result } from "@/api/common/errors/result.js";
import { Agent, type AgentLocation, type AgentQueryParams } from "@/api/model/agent/agent.js";
import { AgentPaths } from "@/api/model/agent/agent-paths.js";
import { AgentText } from "@/api/model/agent/agent-text.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import { AgentDefinitionValidator } from "@/internal/domain/component/agent/agent-definition-validator.js";
import { GENERAL_AGENT_ID } from "@/api/model/agent/general-agent.js";
import type { Session } from "@/api/model/session/session.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { BUILTIN_TOOL_NAMES, MCP_GROUP_TOOL_NAME, SKILL_TOOL_NAME, type ToolDescriptionInput, type TurnTool } from "@/internal/domain/model/tool/tool.js";
import type { TaskRunContext } from "@/internal/domain/model/tool/tool-context.js";
import type { Skill } from "@/api/model/skills/skill.js";

const log = LogFactory.create("agent.manager");

export class AgentManager extends BaseManager {
    protected readonly row = "agentManager";

    private get agentRepository() { return this.container.get("agentRepository"); }
    private get vfsManager() { return this.container.get("vfsManager"); }
    private get vfsVersionManager() { return this.container.get("vfsVersionManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get mcpManager() { return this.container.get("mcpManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get mcpToolAdapter() { return this.container.get("mcpToolAdapter"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get websiteService() { return this.container.get("websiteService"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get toolRegistry() { return this.container.get("toolRegistry"); }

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

    /**
     * 这个定义在一次运行里能用的工具名（按内置注册序）。语句侧拿它筛定义面、装配点拿它造本轮工具实体。
     * 名单：无 tools → 全量；allow → 只留名单；deny → 去掉名单。
     * 硬规则（覆盖 policy）：子运行 → 摘 task（只有两层；看的是这次运行是不是被派生出来的，
     * 不看定义模式：mode 为 all（含缺省）的定义也能被派生）。
     * 特殊处理两种工具：`mcp` 占位换成落库的启用 MCP 工具；没有可运行站点就把 `website` 摘掉。
     */
    // nm-style: keep-public — 生产唯一调用点在 PromptInputManager（引用计数看不到），另有名单策略测试直调；名单筛选是运行装配的前置步骤。
    async getToolNames(definition: AgentDefinition, options: { readonly isChild: boolean }): Promise<{ readonly toolNames: Set<string>; readonly siteSnapshot: NonNullable<ToolDescriptionInput["siteSnapshot"]> }> {
        const allowed = new Set(BUILTIN_TOOL_NAMES);
        if (definition.tools?.allow != null) {
            allowed.clear();
            for (const name of definition.tools.allow) {
                allowed.add(name);
            }
        } else if (definition.tools?.deny != null && definition.tools.deny.length > 0) {
            for (const name of definition.tools.deny) {
                allowed.delete(name);
            }
        }
        if (options.isChild) {
            allowed.delete("task");
        }
        const mcpToolNames: string[] = [];
        if (allowed.has(MCP_GROUP_TOOL_NAME)) {
            allowed.delete(MCP_GROUP_TOOL_NAME);
            const enabled = await this.mcpManager.listEnabledTools();
            if (!enabled.ok) {
                log.warn("读取启用 MCP 工具失败，回退到无 MCP 工具", { detail: enabled.error.message });
            } else {
                for (const name of this.mcpToolAdapter.register(enabled.value)) {
                    mcpToolNames.push(name);
                }
            }
        }
        // 按内置注册序发出：allow 写法不改变模型可见清单的顺序（顺序影响提示词）；MCP 工具排在内置之后。
        const toolNames = new Set<string>();
        for (const name of BUILTIN_TOOL_NAMES) {
            if (allowed.has(name)) {
                toolNames.add(name);
            }
        }
        for (const name of mcpToolNames) {
            toolNames.add(name);
        }
        let siteSnapshot: NonNullable<ToolDescriptionInput["siteSnapshot"]> = [];
        if (toolNames.has(WEBSITE_TOOL_NAME)) {
            const listed = await this.websiteService.queryByParams({ enabled: true });
            if (!listed.ok) {
                log.warn("读取网站站点失败，website 工具描述降级为空站点", { error: listed.error });
            } else {
                siteSnapshot = listed.value
                    .filter((site) => site.runnable)
                    .map((site) => ({ id: site.id, displayName: site.displayName, paramHint: site.request.paramHint }));
                if (siteSnapshot.length === 0) {
                    toolNames.delete(WEBSITE_TOOL_NAME);
                }
            }
        }
        return { toolNames, siteSnapshot };
    }

    /**
     * 把名单变成本轮工具实体：模型看到的声明（描述按这次运行求好值）加绑好会话上下文的 run。
     * 不读盘：名单、生效技能、站点、可派生名单都由调用方备好递进来。
     * skill 的引用集合整回合共用一个可变集合（运行装配点每步重填），没有 skill 工具时返回 undefined。
     */
    // nm-style: keep-public — 一次运行的工具实体装配入口（PromptInputManager 唯一生产调用方）；与 getToolNames 成对，留在 AgentManager 管工具名单与实体。
    async getTurnTools(definition: AgentDefinition, options: { readonly toolNames: ReadonlySet<string>; readonly session: Session; readonly rootSessionId: string; readonly agents: readonly AgentDefinition[]; readonly siteSnapshot: NonNullable<ToolDescriptionInput["siteSnapshot"]>; readonly effectiveSkills: readonly Skill[] | undefined; readonly taskContext: TaskRunContext | undefined }): Promise<{ readonly tools: TurnTool[]; readonly skillsReferencedNames: Set<string> | undefined }> {
        const descriptionInput: ToolDescriptionInput = {
            projectId: options.session.projectId,
            selfAgentName: definition.name,
            siteSnapshot: options.siteSnapshot,
            callableAgents: options.agents
                .filter((agent) => agent.mode !== "primary" && agent.name !== definition.name)
                .map((agent) => ({ name: agent.name, description: agent.description })),
            ...(options.effectiveSkills != null ? { effectiveSkills: options.effectiveSkills } : {}),
        };
        const allowedPaths = VfsRoots.sessionAllowedPaths(options.session.projectId, options.rootSessionId);
        const skillsReferencedNames = options.toolNames.has(SKILL_TOOL_NAME) ? new Set<string>() : undefined;
        const tools: TurnTool[] = [];
        for (const tool of this.toolRegistry.getByNames(options.toolNames)) {
            const declared = tool.definition;
            const description = typeof declared.description === "string" ? declared.description : declared.description(descriptionInput);
            const ctx = {
                session: options.session,
                allowedPaths,
                ...(declared.name === SKILL_TOOL_NAME && skillsReferencedNames != null ? { skills: { referencedNames: skillsReferencedNames } } : {}),
                ...(declared.name === "task" && options.taskContext != null ? { subagent: { parentSessionId: options.session.id, ...options.taskContext } } : {}),
            };
            tools.push({ name: declared.name, description, inputSchema: declared.inputSchema, ...(declared.outputSchema != null ? { outputSchema: declared.outputSchema } : {}), run: (input: unknown) => tool.run(input, ctx) });
        }
        return { tools, skillsReferencedNames };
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
