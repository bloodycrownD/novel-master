/**
 * {@link ProjectAgentConfig} 的 Zod 校验与 wire 序列化。
 *
 * @module domain/model/chat/project-agent-config.schema
 */

import {z} from "zod";
import {AppError} from "@/api/common/errors/app-error.js";
import {Result} from "@/api/common/errors/either.js";
import {agentDefinitionSchema} from "@/internal/domain/model/agent/agent-definition.schema.js";
import {AgentPromptLayoutValidate} from "@/internal/domain/component/agent/validate-agent-prompt-layout.js";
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
        // 块名唯一性门禁（RT-04）随裁决 I 上移到消费侧：本消费点显式调用（HEAD 的
        // agentDefinitionSchema.toWire 内联门禁随布局校验撤出 schema 而搬家，本点
        // 行为不变——重名块 toWire 必须失败，project-agent-config.schema.test 锁此行为）。
        if (config.definition != null) {
            const validated = AgentPromptLayoutValidate.validate(config.definition.prompts);
            if (!validated.ok) return Result.err(validated.error);
        }
        const definition = config.definition != null ? agentDefinitionSchema.toWire(config.definition) : undefined;
        if (definition != null && !definition.ok) return Result.err(definition.error);
        return Result.ok({
            mode: config.mode,
            ...(definition != null && definition.ok ? {definition: definition.value} : {}),
        });
    },
});

export {projectAgentModeSchema};
