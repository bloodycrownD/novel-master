// 来源：internal/domain/repository/llm/tool-definitions.ts 逐字搬迁（driver-system 整改）。
/**
 * Tool registry — LLM tool definitions.
 *
 * @module domain/component/tool/tool-definitions.registry
 */

import type { LlmToolDefinition } from "@/api/model/llm/index.js";
import type { ToolSchema } from "@/internal/domain/manager/tool/core/tool.manager.js";

/**
 * 工具定义面（登记表存储形态去掉 `run` 后的普通数据）：装配方从管理器层登记表按名单回表（resolveTools）
 * `listTools()` 取好后传入，本零件只对定义做同步映射。
 */
export type ToolDefinitionSource<Ctx = unknown> = {
    readonly name: string;
    readonly description: (ctx: Ctx) => string;
    readonly inputSchema: ToolSchema;
};

export const ToolDefinitionsRegistry = {
    /**
   * 把工具定义映射成 LLM 侧定义。
   *
   * 装配期调用：每个工具的 `description` 是 `(ctx) => string` 函数，
   * 这里把 ctx 传进去求值成最终字符串。
   *
     * nm-style: keep-public — 工具定义 → LLM 工具定义的映射契约（description 装配期求值、inputSchema 浅拷贝防下游改到登记表里的声明）由本方法承载；唯一生产调用方 agent-runner.manager 的装配链只消费定义数组，12 处测试直钉映射口径。
     */
    fromRegistry<Ctx>(tools: readonly ToolDefinitionSource<Ctx>[], ctx: Ctx): LlmToolDefinition[] {
        return tools.map((tool) => {
            const inputSchema = {...tool.inputSchema};
            return {
                name: tool.name,
                description: tool.description(ctx),
                inputSchema,
            };
        });
    },
} as const;
