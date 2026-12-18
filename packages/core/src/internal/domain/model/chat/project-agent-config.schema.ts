/**
 * {@link ProjectAgentConfig} 的 Zod 校验与 wire 序列化。
 *
 * @module domain/model/project/project-agent-config.schema
 */

import {z} from "zod";
import {AppError} from "@/api/common/errors/app-error.js";
import {Result} from "@/api/common/errors/result.js";
import {agentDefinitionSchema} from "@/internal/domain/model/agent/agent-definition.schema.js";
import type {ProjectAgentConfig} from "./project-agent-config.js";

const projectAgentModeSchema = z.enum(["follow", "custom"]);

const projectAgentConfigDocumentSchema = z.object({
    mode: projectAgentModeSchema,
    definition: agentDefinitionSchema.optional(),
}).strict().superRefine((value, ctx) => {
    if (value.mode === "custom" && value.definition == null) {
        ctx.addIssue({
            code: "custom",
            message: "error.chat.project_agent_definition_required",
            path: ["definition"],
        });
    }
});

/** 列内 JSON → {@link ProjectAgentConfig}；含 `toWire` 用于持久化。 */
export const projectAgentConfigSchema = Object.assign(projectAgentConfigDocumentSchema, {
    toWire: (config: ProjectAgentConfig): Result<Record<string, unknown>, AppError> => {
        // 块名唯一性门禁（RT-04）已随裁决 I 上移到消费侧（agent-definition.schema.ts
        // 「已下线功能（生产零消费），不留门禁」同款）：本 schema 是已下线面、生产
        // 零消费，不再向上引零件层做布局校验——门禁的唯一活消费点在
        // AgentYamlCodec.encode（component 内路径，agent-definition.test.ts 锁定）。
        const definition = config.definition != null ? agentDefinitionSchema.toWire(config.definition) : undefined;
        if (definition != null && !definition.ok) return Result.err(definition.error);
        return Result.ok({
            mode: config.mode,
            ...(definition != null && definition.ok ? {definition: definition.value} : {}),
        });
    },
});

export {projectAgentModeSchema};
