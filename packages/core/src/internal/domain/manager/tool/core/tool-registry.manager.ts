/**
 * 工具登记表管理器（内部行 toolRegistry）：全局唯一一张「名字 → 工具实体」表，
 * 由取值属性持有，负责注册、注销、按名查、列出与按名单回表取实体。
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { RegisteredTool } from "@/internal/domain/model/tool/tool.js";

/**
 * 工具登记表管理器（登记内部行 toolRegistry，全局唯一实例）：名字 → 工具实体
 * 的那张表是本行的状态，由取值属性持有、不再随方法参数传。回合差异（名单筛选、
 * MCP 占位替换、search 可用性）是名字集合的事，由消费方在调用时装配。
 *
 * @remarks
 * 名字是表的 key，同名再注册即覆盖（留在原位置，不挪到清单末尾）。存储形态是 {@link RegisteredTool}：
 * 自带工具与外部工具（MCP）同住一张表，入参 / 出参校验由消费方（ToolRunner）按声明处理。
 */
export class ToolRegistry {
    /** 全局唯一那张表：名字 → 工具实体，Map 插入序即列出序（模型可见清单的顺序跟它走）。 */
    private readonly table = new Map<string, RegisteredTool>();
    private filled = false;

    /** Registers a tool；同名已在册则覆盖。 */
    register<Ctx>(tool: RegisteredTool<Ctx>): void {
        this.table.set(tool.definition.name, tool as RegisteredTool);
    }

    /** Removes a tool by name. Returns true if removed. */
    unregister(name: string): boolean {
        return this.table.delete(name);
    }

    /** Returns a tool by name or `undefined`. */
    get(name: string): RegisteredTool | undefined {
        this.fillBuiltins();
        return this.table.get(name);
    }

    /** Returns all registered tool names (in insertion order). */
    list(): string[] {
        this.fillBuiltins();
        return [...this.table.keys()];
    }

    /**
     * 按名字序回表取工具实体（名单筛选产物 → 提示词定义面装配的唯一通道），保持名单顺序。
     * 不在册的名字跳过：MCP 工具动态注册 / 注销，名单与表之间可能已错位，少一个工具不该让整回合失败。
     */
    // nm-style: keep-public — 回表取实体是「列出工具」同族的表操作（get/list/getByNames 同属一张表的读面），生产唯一调用点在 agent-runner 定义面装配、另有 12 处测试直用。
    getByNames(names: Iterable<string>): RegisteredTool[] {
        this.fillBuiltins();
        const found: RegisteredTool[] = [];
        for (const name of names) {
            const tool = this.table.get(name);
            if (tool != null) {
                found.push(tool);
            }
        }
        return found;
    }

    /**
     * 第一次读表时登记内置工具，只做一次（登记表行体只允许 new，装配收进类内）。
     * 内置工具排在前面；此前已登记的条目（如 MCP 工具）保持原相对顺序接在后面。
     */
    private fillBuiltins(): void {
        if (this.filled) {
            return;
        }
        this.filled = true;
        const earlier = [...this.table];
        this.table.clear();
        const builtins: RegisteredTool[] = [CoreContainer.get("readTool"), CoreContainer.get("writeTool"), CoreContainer.get("editTool"), CoreContainer.get("fsTool"), CoreContainer.get("globTool"), CoreContainer.get("grepTool"), CoreContainer.get("subagentTool"), CoreContainer.get("skillTool"), CoreContainer.get("curlTool"), CoreContainer.get("websiteTool")];
        for (const tool of builtins) {
            this.register(tool);
        }
        for (const [name, tool] of earlier) {
            if (!this.table.has(name)) {
                this.table.set(name, tool);
            }
        }
    }
}
