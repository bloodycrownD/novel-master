/**
 * Agent 实体 → YAML 文本的单源转换：有效实体经 {@link AgentYamlCodec.encode}
 * 序列化，无效实体不序列化。
 *
 * @module api/model/agent/agent-text
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { Agent } from "./agent.js";
import { AgentYamlCodec } from "./agent-yaml-codec.js";

export const AgentText = {
    /** 有效实体转 YAML 文本；无效或缺少定义时返回 AGENT_INVALID_SCHEMA。 */
    from(agent: Agent): Result<string, AppError> {
        if (!agent.valid || agent.definition == null) {
            return Result.err(new AppError("AGENT_INVALID_SCHEMA", { detail: agent.invalidReason ?? "agent definition is invalid" }));
        }
        return AgentYamlCodec.encode(agent.definition);
    },
} as const;
