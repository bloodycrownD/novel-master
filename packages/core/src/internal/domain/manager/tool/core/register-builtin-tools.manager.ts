/**
 * Registers V2 builtin workspace file tools + 静态 task / skill / curl / search
 * 工具 + `mcp` 占位（策略层的「MCP」一项，spec §D）进全局唯一那张工具表，外加
 * 装配期 MCP 工具快照注册。占位永远在册（名单筛选与保存校验把 `mcp` 当已知名）；
 * `registerMcpTools` 在名单筛选**之后**由 run-agent-turn 调用，把快照条目注册成
 * 实际的 `mcp__` 工具并把它们并进本回合名字集合——「本回合不用占位」由回合
 * 名单展开负责，不再从表里注销占位。
 *
 * 所属包 `tool/core`：工具机制本身——工具契约与类型、注册表、执行器、结果块拼装、输出格式化、溢出接收、内置工具共享上下文与内置工具装配总入口。
 *
 * @module domain/manager/tool/core/register-builtin-tools
 */

import {McpToolSlug} from "@/internal/domain/component/mcp/mcp-tool-name-formatter.js";
import {McpToolAdapter} from "@/internal/domain/manager/mcp/to-nm-tool.manager.js";
import {CoreContainer} from "@/api/registry/core-container.js";
import type {McpToolSnapshot} from "@/api/model/mcp/mcp-tool-snapshot.js";
import {LogFactory} from "@/api/common/log/log-factory.js";
import type {RegisteredTool} from "@/internal/domain/manager/tool/core/tool.manager.js";
import type {BuiltinToolContext} from "./builtin-tool-context.manager.js";
import {FileTools} from "../vfs/vfs-tools.manager.js";
import {subagentTool} from "../subagent/subagent-tool.manager.js";
import {skillTool} from "../skill/skill-tool.manager.js";
import {curlTool} from "../curl/curl-tool.manager.js";
import {searchTool} from "../search/search-tool.manager.js";

const log = LogFactory.create("tool.mcp");

/** 内置工具实体清单（注册序；register / ensure / names 共用同一来源，名单与顺序同注册表）。 */
const builtinTools = (): RegisteredTool<BuiltinToolContext>[] => [...FileTools.create(), subagentTool, skillTool, curlTool, searchTool, McpToolAdapter.groupTool()];

export const BuiltinTools = {
    /** 工具登记表管理器（内部行 toolRegistry）：全局唯一那张表住它的取值属性。 */
    get toolRegistry() { return CoreContainer.get("toolRegistry"); },

    /**
   * 内置名单（注册序）：名单筛选（FilterToolNames 的输入）与 agent 定义保存
   * 校验的 registeredToolNames 同源。无 IO、无注入依赖，装配结果确定。
   */
    names(): string[] {
        return builtinTools().map((tool) => tool.name);
    },

    /**
   * 确保内置工具在册（幂等：缺位补注册，已知名跳过）。一张全局表后装配点
   * 不再每回合现造表，改为各装配入口按需调本方法补注册。
   *
   * task / skill 是静态对象，description 是 lambda，装配期由
   * `ToolDefinitionsRegistry.fromRegistry` 分别读 `ctx.subagent.callableAgents` /
   * `ctx.skills.effective` 求值。task 是否对 LLM 可见由 `AgentTools.resolveNames`
   * 的 depth 判断控制（孙 agent depth>=2 deny）；skill 由
   * tools.allow/deny 与技能总开关控制（与 task 同机制，无静态白名单）；
   * curl / search 不在任何摘除分支内，主/子/孙 agent 全深度可用，网络入口
   * 经 `ctx.fetchFn` 可选注入（缺省 globalThis.fetch）；search 另读
   * `ctx.search` 闭包解析引擎（未装配时 run 返回可读错误）。
   *
   * `agent` 工具已随智能体定义文件化移除——管理定义改用通用
   * 文件工具读写 `meta/agents/*.yaml`，本注册表不再有该工具。
   *
   * `mcp` 占位（`McpToolAdapter.groupTool()`）与其他工具平等地参与名单筛选
   * 与保存校验；它不会出现在模型可见清单里（回合名单展开时被 mcp__ 工具
   * 替换，run-agent-turn 在筛选后调用）。
   */
    ensure(): void {
        const registry = this.toolRegistry;
        for (const tool of builtinTools()) {
            if (registry.get(tool.name) == null) {
                registry.register(tool);
            }
        }
    },

    /**
   * MCP 快照注册（spec §六 / §D / Step 9）：把快照条目经 `McpToolAdapter.toNmTool`
   * 转成 `mcp__<server>__<tool>` 工具注册进全局表（description 同步取快照、
   * inputSchema 宽松接收），返回本批注册名（注册序，回合装配点把它们并进
   * 本回合名字集合）。连接通道在调用时经 mcp 行现取（连接管理器是应用级
   * 单例，工具实体不闭包它；serverId 由本处按快照绑定，MCP 侧原始工具名
   * 留到 run 透传）。
   *
   * 同名只注册第一个：真正的撞名判定在连接管理器读取缓存时做（cachedTools
   * 不返回撞名工具），本处只是不让重复名走到 `ToolRegistry.register` 的断言上
   * 的最后防线；被跳过的重复名打 warn 留排查线索。已在册的同名条目先注销再
   * 注册（每回合以当代快照换新实体）；不在本批快照里的旧 `mcp__` 条目不动
   * ——进行中回合按名字回表仍查得到，报错通道与改前一致。
   *
   * 占位 `mcp` 不由本方法注销：它留在表里当名单已知名。
   */
  // nm-style: keep-public — spec 变更点清单指定本文件承接 registerMcpTools（与 ensure 同族的注册编排）；占位替换与去重认识工具表与快照模型，内联会把 tool 域逻辑上移进 service 层。
    registerMcpTools(snapshot: readonly McpToolSnapshot[]): readonly string[] {
        const registry = this.toolRegistry;
        const registered: string[] = [];
        const seen = new Set<string>();
        const duplicates: string[] = [];
        for (const entry of snapshot) {
            const name = McpToolSlug.toolName(entry.serverId, entry.toolName);
            if (seen.has(name)) {
                duplicates.push(name);
                continue;
            }
            seen.add(name);
            registry.unregister(name);
            registry.register(McpToolAdapter.toNmTool(entry, {call: (toolName, args, signal) => CoreContainer.get("mcpRuntime").connectionManager.callTool(entry.serverId, toolName, args, signal)}));
            registered.push(name);
        }
        if (duplicates.length > 0) {
            log.warn("重复的工具名只注册了第一个", {duplicates: duplicates.sort()});
        }
        return registered;
    },
} as const;
