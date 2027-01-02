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
    /** 全局唯一一张表：名字 → 工具实体；Map 插入序即列出序（模型可见清单的顺序跟它走）。 */
    private readonly table = new Map<string, RegisteredTool>();

    // nm-style: keep-public — 内置工具实体清单由登记表行（core-rows）在构造时取用，是行的装配入口。
    /** 十个内置工具实体（登记序与内置名单一致）；装配登记表行时交给构造函数，测试可以不带。 */
    static builtins(): RegisteredTool[] {
        return [CoreContainer.get("readTool"), CoreContainer.get("writeTool"), CoreContainer.get("editTool"), CoreContainer.get("fsTool"), CoreContainer.get("globTool"), CoreContainer.get("grepTool"), CoreContainer.get("subagentTool"), CoreContainer.get("skillTool"), CoreContainer.get("curlTool"), CoreContainer.get("websiteTool")];
    }

    /** 内置工具排在前面；之后登记的条目（如 MCP 工具）按登记先后接在后面。 */
    constructor(builtins: readonly RegisteredTool[] = []) {
        for (const tool of builtins) {
            this.register(tool);
        }
    }

    /** Registers a tool；同名已在册则覆盖（留在原位置）。 */
    register<Ctx>(tool: RegisteredTool<Ctx>): void {
        this.table.set(tool.definition.name, tool as RegisteredTool);
    }

    /** Removes a tool by name. Returns true if removed. */
    unregister(name: string): boolean {
        return this.table.delete(name);
    }

    /** Returns a tool by name or `undefined`. */
    get(name: string): RegisteredTool | undefined {
        return this.table.get(name);
    }

    /** Returns all registered tool names (in insertion order). */
    list(): string[] {
        return [...this.table.keys()];
    }

    /**
     * 按名字序回表取工具实体（名单筛选产物 → 提示词定义面装配的惟一通道），保持名单顺序。
     * 不在册的名字跳过：MCP 工具动态注册 / 注销，名单与表之间可能已错位，少一个工具不该整回合失败。
     */
    // nm-style: keep-public — 回表取实体是「列出工具」同时的表操作（get/list/getByNames 同属一张表的读面）；生产唯一调用点在回合装配，另有测试调用
    getByNames(names: Iterable<string>): RegisteredTool[] {
        const found: RegisteredTool[] = [];
        for (const name of names) {
            const tool = this.table.get(name);
            if (tool != null) {
                found.push(tool);
            }
        }
        return found;
    }
}
