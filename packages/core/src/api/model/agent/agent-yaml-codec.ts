/**
 * Agent 定义的 YAML 文本编解码（`SerializationParseText.parse` 与 `SerializationStringifyText.stringify` 的单源）。
 *
 * 双端此前各有一份逐字实现（desktop / mobile 的 `agent-yaml.service`），它们只是
 * core 序列化能力的转发；这里收敛后两端只剩对话框编排。
 *
 * 格式解码只做结构解析（布局校验上移消费侧），本零件在 decode / encode
 * 两端显式调用 {@link AgentPromptLayoutValidator}。
 *
 * @module api/model/agent/agent-yaml-codec
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SerializationParseText } from "@/api/common/serialization/serialization-parse-text.js";
import { SerializationStringifyText } from "@/api/common/serialization/serialization-stringify-text.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import { agentDefinitionSchema } from "./agent-definition.schema.js";
import { AgentPromptLayoutValidator } from "./agent-prompt-layout.validator.js";

export const AgentYamlCodec = {
    /** YAML 文本 → {@link AgentDefinition}；语法错、结构不符与布局违规沿 `Result.err` 返回。 */
    decode(yaml: string): Result<AgentDefinition, AppError> {
        const parsed = SerializationParseText.parse(yaml, "yaml");
        if (!parsed.ok) {
            return Result.err(parsed.error);
        }
        const decoded = agentDefinitionSchema.decode(parsed.value);
        if (!decoded.ok) {
            return Result.err(decoded.error);
        }
        const layout = AgentPromptLayoutValidator.validate(decoded.value.prompts);
        if (!layout.ok) {
            return Result.err(layout.error);
        }
        return Result.ok(decoded.value);
    },

    /**
     * {@link AgentDefinition} → YAML 文本；布局门禁（块名重名等）沿 `Result.err` 返回。
     * 只有校验成功的文档才会被序列化——不能把 Result 信封本身写进文件
     * （那样导出的文件再导入必失败）。
     */
    encode(def: AgentDefinition): Result<string, AppError> {
        const validated = AgentPromptLayoutValidator.validate(def.prompts);
        if (!validated.ok) {
            return Result.err(validated.error);
        }
        const doc = agentDefinitionSchema.toWire(def);
        if (!doc.ok) {
            return Result.err(doc.error);
        }
        return Result.ok(SerializationStringifyText.stringify(doc.value, "yaml"));
    },
} as const;
