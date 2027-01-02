/**
 * 回合工具管理器（内部行 turnToolManager）：给一个会话和它的 agent 定义，查出这一步能用的工具实体。
 * 名单策略（allow / deny、子会话摘 task、mcp 占位展开、website 无站点摘除）、生效技能 / 站点读取与
 * 工具实体装配都收在这里；定义由调用方解析后传入，不在这里重复查。
 *
 * @module domain/manager/tool/core/turn-tool.manager
 */

import { Result } from "@/api/common/errors/result.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import type { Session } from "@/api/model/session/session.js";
import { ToolRunScope } from "@/internal/domain/model/tool/tool-context.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { BUILTIN_TOOL_NAMES, MCP_GROUP_TOOL_NAME, TurnTool } from "@/internal/domain/model/tool/tool.js";

const log = LogFactory.create("turn-tool.manager");

// nm-style: keep-tmp-rule — 本管理器不开事务，不进事务范围名单；行已登记在 core-rows。
export class TurnToolManager extends BaseManager {
    protected readonly row = "turnToolManager";

    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get mcpManager() { return this.container.get("mcpManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get mcpToolAdapter() { return this.container.get("mcpToolAdapter"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get toolRepository() { return this.container.get("toolRepository"); }

    /**
     * 这个会话和定义在这一步能用的工具实体。名单：无 tools → 全量；allow → 只留名单；deny → 去掉名单。
     * 硬规则（覆盖 policy）：子运行 → 摘 task（只有两层；看的是这次运行是不是被派生出来的，不看定义模式）。
     * `mcp` 占位换成落库的启用 MCP 工具。
     * 描述不在这里求值：声明带着按会话求描述的函数，拼提示词时才调。
     */
    async queryTurnTools(session: Session, definition: AgentDefinition): Promise<Result<readonly TurnTool[], AppError>> {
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
        if (session.parentSessionId != null) {
            allowed.delete("task");
        }
        // 按内置注册序发出：allow 写法不改变模型可见清单的顺序（顺序影响提示词）；MCP 工具排在内置之后。
        const toolNames = new Set<string>();
        for (const name of BUILTIN_TOOL_NAMES) {
            if (allowed.has(name)) {
                toolNames.add(name);
            }
        }
        if (allowed.has(MCP_GROUP_TOOL_NAME)) {
            const enabled = await this.mcpManager.listEnabledTools();
            if (!enabled.ok) {
                log.warn("读取启用 MCP 工具失败，回退到无 MCP 工具", { detail: enabled.error.message });
            } else {
                for (const name of this.mcpToolAdapter.register(enabled.value)) {
                    toolNames.add(name);
                }
            }
        }
        const tools: TurnTool[] = [];
        for (const tool of this.toolRepository.queryByNames(toolNames)) {
            const declared = tool.definition;
            const ctx = new ToolRunScope(session);
            tools.push(new TurnTool(declared.name, (toolSession) => declared.description(toolSession), declared.inputSchema, declared.outputSchema, (input: unknown) => tool.run(input, ctx)));
        }
        return Result.ok(tools);
    }
}
