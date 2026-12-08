/**
 * {@link SessionAgentConfig} 的 Zod 校验与 wire 序列化。
 *
 * @module domain/model/chat/session-agent-config.schema
 */

import { z } from "zod";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { SessionAgentConfig } from "@/api/model/chat/session-agent-config.js";

const sessionAgentConfigDocumentSchema = z.object({
    agentId: z.string().min(1),
    modelId: z.string().min(1).optional(),
}).strict();

/** 列内 JSON → {@link SessionAgentConfig}；含 `toWire` 用于持久化。 */
export const sessionAgentConfigSchema = Object.assign(sessionAgentConfigDocumentSchema, {
    toWire: (config: SessionAgentConfig): Result<Record<string, unknown>, AppError> =>
        Result.ok({ agentId: config.agentId, ...(config.modelId != null ? { modelId: config.modelId } : {}) }),
});
