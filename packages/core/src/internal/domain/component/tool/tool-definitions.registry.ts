// 来源：internal/domain/repository/llm/tool-definitions.ts 逐字搬迁（driver-system 整改）。
/**
 * Tool registry — LLM tool definitions.
 *
 * @module domain/component/tool/tool-definitions.registry
 */

import type { z } from "zod";
import type { LlmToolDefinition } from "@/api/model/llm/index.js";
import { SerializationZodToJsonSchema } from "@/api/common/serialization/serialization-zod-to-json-schema.js";

/**
 * 工具定义面（登记表存储形态去掉 `run` 后的普通数据）：装配方从管理器层登记表按名单回表（resolveTools）
 * `listTools()` 取好后传入，本零件只对定义做同步映射。
 */
export type ToolDefinitionSource<Ctx = unknown> = {
    readonly name: string;
    readonly description: (ctx: Ctx) => string;
} & ({ readonly inputSchema: z.ZodType<unknown> } | { readonly inputJsonSchema: Readonly<Record<string, unknown>> });

export const ToolDefinitionsRegistry = {
    /**
   * 把工具定义映射成 LLM 侧定义。
   *
   * 装配期调用：每个工具的 `description` 是 `(ctx) => string` 函数，
   * 这里把 ctx 传进去求值成最终字符串。
   *
   * nm-style: keep-public — 工具定义 → LLM 工具定义的映射契约（自带工具 zod inputSchema 转 JSON Schema、外部工具 inputJsonSchema 原样透出不回退）由本方法承载；唯一生产调用方 agent-runner.manager 的装配链只消费定义数组，12 处测试直钉映射口径。
   */
    fromRegistry<Ctx>(tools: readonly ToolDefinitionSource<Ctx>[], ctx: Ctx): LlmToolDefinition[] {
        return tools.map((tool) => {
            // 自带工具：zod inputSchema 转 JSON Schema；外部工具（判别式 `"inputSchema" in tool`）：
            // 声明就是现成 JSON Schema，原样透出、不经 zod（转不了也不回退，见模型层外部工具注释）。
            const inputSchema = "inputSchema" in tool ? SerializationZodToJsonSchema.toJsonSchema(tool.inputSchema) : {...tool.inputJsonSchema};
            return {
                name: tool.name,
                description: tool.description(ctx),
                inputSchema,
            };
        });
    },
} as const;
