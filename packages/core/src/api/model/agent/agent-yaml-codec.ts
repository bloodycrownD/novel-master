/**
 * Agent 定义的 YAML 文本编解码（`SerializationParseText.parse`/`SerializationDecode.decode`
 * 与 `SerializationEncode.encode`/`SerializationStringifyText.stringify` 的单源）。
 *
 * 双端此前各有一份逐字实现（desktop / mobile 的 `agent-yaml.service`），它们只是
 * core 序列化能力的转发；这里收敛后两端只剩对话框编排。
 *
 * schema 只做结构 strip/parse（裁决 I：布局校验上移消费侧），本零件在 decode/encode
 * 两端显式调用 {@link AgentPromptLayoutValidator}（model 层同目录直调），
 * 与旧「schema superRefine/toWire 内联校验」逐错误等价。
 *
 * @module api/model/agent/agent-yaml-codec
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SerializationDecode } from "@/api/common/serialization/serialization-decode.js";
import { SerializationEncode } from "@/api/common/serialization/serialization-encode.js";
import { SerializationParseText } from "@/api/common/serialization/serialization-parse-text.js";
import { SerializationStringifyText } from "@/api/common/serialization/serialization-stringify-text.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import { agentDefinitionSchema } from "./agent-definition.schema.js";
import { AgentPromptLayoutValidator } from "./agent-prompt-layout.validator.js";

export const AgentYamlCodec = {
    /** YAML 文本 → {@link AgentDefinition}；语法错、schema 违规与布局违规沿 `Result.err` 返回。 */
    decode(yaml: string): Result<AgentDefinition, AppError> {
        const parsed = SerializationParseText.parse(yaml, "yaml");
        if (!parsed.ok) return Result.err(parsed.error);
        const decoded = SerializationDecode.decode(parsed.value, agentDefinitionSchema);
        if (!decoded.ok) return Result.err(decoded.error);
        // 布局校验上移（裁决 I）：schema 不再内联布局门禁，这里对解码产物显式校验，
        // 错误对象与旧 superRefine 数据通道携带的 PromptLayoutError 逐字段一致。
        const layout = AgentPromptLayoutValidator.validate(decoded.value.prompts);
        if (!layout.ok) return Result.err(layout.error);
        return Result.ok(decoded.value);
    },

    /**
     * {@link AgentDefinition} → YAML 文本；布局门禁（块名重名等）与 toWire 失败沿
     * `Result.err` 返回。只有校验成功的文档才会被序列化——不能把 Result 信封本身
     * 写进文件（那样导出的文件再导入必失败）。
     */
    encode(def: AgentDefinition): Result<string, AppError> {
        // 布局校验上移（裁决 I）：旧 toWire 内联的 RT-04 块名唯一性门禁改在编码入口显式调用，
        // 错误沿 `Result.err` 原样回传（key / detail / descriptor 不变）。
        const validated = AgentPromptLayoutValidator.validate(def.prompts);
        if (!validated.ok) return Result.err(validated.error);
        let doc: Result<unknown, AppError>;
        try {
            doc = SerializationEncode.encode(def, agentDefinitionSchema);
        } catch (error) {
            // toWire 直接读取 def.prompts 等字段，形状不符的入参会抛 TypeError，统一转译成定义级失败。
            const detail = error instanceof Error ? error.message : String(error);
            return Result.err(new AppError("AGENT_INVALID_SCHEMA", { detail }));
        }
        if (!doc.ok) return Result.err(doc.error);
        return Result.ok(SerializationStringifyText.stringify(doc.value, "yaml"));
    },
} as const;
