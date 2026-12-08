/**
 * {@link ProjectAgentConfig} 的 Zod 校验与 wire 序列化。
 *
 * @module domain/model/chat/project-agent-config.schema
 */

import {z} from "zod";
import {AppError} from "@/api/common/errors/app-error.js";
import {Result} from "@/api/common/errors/either.js";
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
        const definition = config.definition != null ? agentDefinitionSchema.toWire(config.definition) : undefined;
        if (definition != null && !definition.ok) return Result.err(definition.error);
        return Result.ok({
            mode: config.mode,
            ...(definition != null && definition.ok ? {definition: definition.value} : {}),
        });
    },
});

export {projectAgentModeSchema};
