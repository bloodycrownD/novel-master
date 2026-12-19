/**
 * 内置工具装配入口（BuiltinTools）：静态内置工具清单（vfs 文件工具 + task /
 * skill / curl / search + `mcp` 占位）的注册与幂等补注册，以及把 MCP 快照条目
 * 转成 `mcp__*` 工具注册进全局表。
 */

import { McpToolSlug } from "@/internal/domain/component/mcp/mcp-tool-name-formatter.js";
import { McpToolAdapter } from "@/internal/domain/manager/mcp/to-nm-tool.manager.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { McpToolSnapshot } from "@/api/model/mcp/mcp-tool-snapshot.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import type { RegisteredTool } from "@/internal/domain/manager/tool/core/tool.manager.js";
import type { BuiltinToolContext } from "./builtin-tool-context.manager.js";
import { FileTools } from "../vfs/vfs-tools.manager.js";
import { subagentTool } from "../subagent/subagent-tool.manager.js";
import { skillTool } from "../skill/skill-tool.manager.js";
import { curlTool } from "../curl/curl-tool.manager.js";
import { searchTool } from "../search/search-tool.manager.js";

const log = LogFactory.create("tool.mcp");

/** 内置工具实体清单（注册序；register / ensure / names 共用同一来源，名单与顺序同注册表）。 */
const builtinTools = (): RegisteredTool<BuiltinToolContext>[] => [...FileTools.create(), subagentTool, skillTool, curlTool, searchTool, McpToolAdapter.groupTool()];

export const BuiltinTools = {
    /** 工具登记表管理器（内部行 toolRegistry）：全局唯一那张表住它的取值属性。 */
    get toolRegistry() { return CoreContainer.get("toolRegistry"); },
    /** MCP 运行时（内部行 mcpRuntime）：工具调用通道经它的连接管理器走。 */
    get mcpRuntime() { return CoreContainer.get("mcpRuntime"); },

    /** 内置名单（注册序）：名单筛选与 agent 定义保存校验同源；无 IO、无注入依赖。 */
    names(): string[] {
        return builtinTools().map((tool) => tool.name);
    },

    /** 确保内置工具在册（幂等：缺位补注册，已知名跳过）；各装配入口按需调用补注册。 */
    // nm-style: keep-public — 内置工具注册入口（run-agent-turn 按需补注册，名单筛选与定义校验同源 BuiltinTools.names）；内联会把注册编排上移进 service 层。
    ensure(): void {
        for (const tool of builtinTools()) {
            if (this.toolRegistry.get(tool.name) == null) {
                this.toolRegistry.register(tool);
            }
        }
    },

    /**
     * 把 MCP 快照条目经 `McpToolAdapter.toNmTool` 转成 `mcp__<server>__<tool>`
     * 注册进全局表，返回本批注册名（注册序，调用方把它们并进本回合名字集合）。
     * 同名只注册第一个（重复名打 warn）；已在册的同名条目先注销再注册，以当代快照
     * 换新实体；不在本批快照里的旧 `mcp__` 条目不动。占位 `mcp` 不注销。
     */
    // nm-style: keep-public — 挂载 registerMcpTools 的注册编排（与 ensure 同族）；占位替换与去重认识工具表与快照模型，内联会把 tool 域逻辑上移进 service 层。
    registerMcpTools(snapshot: readonly McpToolSnapshot[]): readonly string[] {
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
            this.toolRegistry.unregister(name);
            const deps = {
                call: (toolName: string, args: unknown, signal: AbortSignal) =>
                    this.mcpRuntime.connectionManager.callTool(entry.serverId, toolName, args, signal),
            };
            this.toolRegistry.register(McpToolAdapter.toNmTool(entry, deps));
            registered.push(name);
        }
        if (duplicates.length > 0) {
            log.warn("重复的工具名只注册了第一个", {duplicates: duplicates.sort()});
        }
        return registered;
    },
} as const;
