// 来源：internal/domain/repo/llm/tool-definitions.ts 逐字搬迁（driver-system 整改）。
/**
 * Tool registry — LLM tool definitions.
 *
 * @module domain/component/tool/tool-definitions
 */

import type { ToolRegistry } from "@/internal/domain/component/tool/tool-registry.js";
import type { LlmToolDefinition } from "@/api/model/llm/index.js";
import { SerializationZodToJsonSchema } from "@/api/common/serialization/zod-to-json-schema.js";

export const ToolDefinitions = {
    /**
   * 把 registry 里所有工具映射成 LLM 侧定义。
   *
   * 装配期调用：每个工具的 `description` 是 `(ctx) => string` 函数，
   * 这里把 ctx 传进去求值成最终字符串。
   *
   * nm-style: keep-public — registry → LLM 工具定义的映射契约（自带工具 zod inputSchema 转 JSON Schema、外部工具 inputJsonSchema 原样透出不回退）由本方法承载；唯一生产调用方 agent-runner.manager 的装配链只消费定义数组，12 处测试直钉映射口径。
   */
    fromRegistry<Ctx>(registry: ToolRegistry<Ctx>, ctx: Ctx): LlmToolDefinition[] {
        return registry.list().map((name) => {
            const tool = registry.get(name)!;
            // 自带工具：zod inputSchema 转 JSON Schema；外部工具（判别式 `"inputSchema" in tool`）：
            // 声明就是现成 JSON Schema，原样透出、不经 zod（转不了也不回退，见 ExternalTool 注释）。
            const inputSchema = "inputSchema" in tool ? SerializationZodToJsonSchema.toJsonSchema(tool.inputSchema) : {...tool.inputJsonSchema};
            return {
                name: tool.name,
                description: tool.description(ctx),
                inputSchema,
            };
        });
    },
} as const;
