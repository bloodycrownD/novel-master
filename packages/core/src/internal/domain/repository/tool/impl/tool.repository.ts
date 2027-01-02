/**
 * 工具登记仓储（进程内）。
 *
 * 「名字 → 工具实体」那张全局唯一的表：构造时登记十个内置工具，MCP 工具在运行期登记 / 注销。
 * 不落库——进程重启后回到只有内置工具的状态，所以本行是常驻行，事务范围容器里取到的也是同一份。
 *
 * @module domain/repo/tool/tool.repository
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { RegisteredTool } from "@/internal/domain/model/tool/tool.js";

export class ToolRepository {
    private readonly toolsByName = new Map<string, RegisteredTool>();

    /** 构造即登记十个内置工具（登记序与内置名单一致）；之后登记的条目（如 MCP 工具）按登记先后接在后面。 */
    constructor() {
        for (const tool of [CoreContainer.get("readTool"), CoreContainer.get("writeTool"), CoreContainer.get("editTool"), CoreContainer.get("fsTool"), CoreContainer.get("globTool"), CoreContainer.get("grepTool"), CoreContainer.get("subagentTool"), CoreContainer.get("skillTool"), CoreContainer.get("curlTool"), CoreContainer.get("websiteTool")]) {
            this.insertTool(tool);
        }
    }

    /** 按名取工具实体，不在册交回 undefined。 */
    queryByName(name: string): RegisteredTool | undefined {
        return this.toolsByName.get(name);
    }

    /**
     * 按名单序回表取工具实体（名单筛选产物 → 提示词定义面装配的惟一通道），保持名单顺序。
     * 不在册的名字跳过：MCP 工具动态登记 / 注销，名单与表之间可能已错位，少一个工具不该整回合失败。
     */
    queryByNames(names: Iterable<string>): RegisteredTool[] {
        const found: RegisteredTool[] = [];
        for (const name of names) {
            const tool = this.toolsByName.get(name);
            if (tool != null) {
                found.push(tool);
            }
        }
        return found;
    }

    /** 登记一个工具；同名已在册则覆盖（留在原位置）。 */
    insertTool<Ctx>(tool: RegisteredTool<Ctx>): void {
        this.toolsByName.set(tool.definition.name, tool as RegisteredTool);
    }

    /** 按名注销；没有登记时什么都不做。 */
    deleteByName(name: string): void {
        this.toolsByName.delete(name);
    }
}
