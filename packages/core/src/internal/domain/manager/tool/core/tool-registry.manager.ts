/**
 * Tool registry manager: store and resolve tools by unique name.
 *
 * 所属包 `tool/core`：工具机制本身——工具契约与类型、注册表、执行器、结果块拼装、输出格式化、溢出接收、内置工具共享上下文与内置工具装配总入口。
 *
 * @module domain/manager/tool/core/tool-registry
 */

import { assert } from "@/api/common/util/assert.js";
import type { RegisteredTool } from "@/internal/domain/manager/tool/core/tool.manager.js";

/**
 * 工具登记表管理器（登记内部行 toolRegistry，全局唯一实例）：名字 → 工具实体
 * 的那张表是本行的状态，由取值属性持有、不再随方法参数传。注册、注销、按名字
 * 查、列出工具是对这张表的方法，不带每回合状态——回合差异（名单筛选、MCP
 * 占位替换、search 可用性）是名字集合的事，由消费方在调用时装配。
 *
 * @remarks
 * Names are unique. Duplicate registrations are rejected (safer than last-wins).
 * 存储形态是 {@link RegisteredTool}：自带工具与外部工具（MCP）同住一张表，
 * 两者的判别与校验差异由消费方（ToolRunner / ToolDefinitionsRegistry）处理。
 */
export class ToolRegistry {
    /** 全局唯一那张表：名字 → 工具实体，Map 插入序即列出序（模型可见清单的顺序跟它走）。 */
    private readonly table = new Map<string, RegisteredTool>();

    /**
   * Registers a tool.
   *
   * @remarks
   * 重名注册是装配期 API 误用（名字唯一是注册表不变量，调用方无法据其做运行时决策），
   * 按错误通道矩阵第 4 条走 assert 编程护栏，不进业务错误通道。表按名字统一存取，
   * 各工具自己的 ctx 形参在写入位收窄（description 是属性位函数型，跨 Ctx 不协变）。
   */
    register<Ctx>(tool: RegisteredTool<Ctx>): void {
        assert(!this.table.has(tool.name), `Tool already registered: ${tool.name}`);
        this.table.set(tool.name, tool as RegisteredTool);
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
   * 按名字序回表取工具实体（名单筛选产物 → 提示词定义面装配的唯一通道）。
   * 名单里的名字必须都在册——名字来自本表的列出 / 注册序名单与占位替换，
   * 缺失属装配不变量破坏，assert 编程护栏。
   *
   * nm-style: keep-public — 回表取实体是「列出工具」同族的表操作（get/list/resolveTools
   * 同属一张表的读面），生产唯一调用点在 agent-runner 定义面装配、另有 12 处测试直用；
   * 内联进消费方会把表的不变量（在册校验）搬出管理器。
   */
    resolveTools(names: Iterable<string>): RegisteredTool[] {
        return [...names].map((name) => {
            const tool = this.table.get(name);
            assert(tool != null, `Tool not registered: ${name}`);
            return tool;
        });
    }

    /**
   * Clears the table (for tests only).
   * @internal
   */
    clear(): void {
        this.table.clear();
    }
}
