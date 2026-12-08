/**
 * 智能体配置 wire 有效性判定。
 *
 * @module domain/component/agent/stored-config-validity/assess-agent-definition-wire
 */

import { Coerce } from "@/api/common/coerce.js";
import { Guards } from "@/api/common/guards.js";
import { agentDefinitionSchema } from "@/internal/domain/model/agent/agent-definition.schema.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import { AgentPromptLayoutNormalize } from "@/internal/domain/model/prompt/normalize-agent-prompt-layout.js";
import { SerializationDecode } from "@/api/common/serialization/decode.js";
import type { StoredConfigHealth } from "./types.js";

const REMOVED_FEATURE_KEYWORDS = [
    "prompts.blocks",
    "preferredModelId",
    "prompts.regions",
    "prompts.chat",
    "legacy nested model",
] as const;

export const AgentDefinitionWire = {
    /**
   * 将智能体配置 wire 判定为 valid / invalid。
   */
    assess(raw: unknown): StoredConfigHealth<AgentDefinition> {
        // decode 已 Result 化（错误通道迁移四期）。两条失败通道都归 invalid，分类关键词
        // 与 message 透传规则不变：① decode 的 `Result.err`（zod issue）；② schema
        // preprocess 的同步 throw（zod v4 的 safeParse 不把 transform/preprocess 抛错
        // 折进 issue，会原样穿透 decode，必须在这里兜住）。
        try {
            const decoded = SerializationDecode.decode(raw, agentDefinitionSchema);
            if (!decoded.ok) {
                const message = decoded.error.message;
                return { status: "invalid", code: REMOVED_FEATURE_KEYWORDS.some((keyword) => message.includes(keyword)) ? "removed_feature" : "broken_wire", message };
            }
            return { status: "valid", value: decoded.value };
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            return { status: "invalid", code: REMOVED_FEATURE_KEYWORDS.some((keyword) => message.includes(keyword)) ? "removed_feature" : "broken_wire", message };
        }
    },

    /**
   * 从存储读取智能体定义：支持 wire 文档与已解析的领域对象。
   *
   * 项目 `agent_config_json.definition` 与 registry `get()` 返回领域形态
   *（`prompts.persist` 为数组），不可直接走 wire 判定。
   *
   * nm-style: keep-public — 存储双形态甄别判据（无 schemaVersion ∧ name/prompts 形状齐全即领域对象，否则回落 wire assess）由本方法承载；唯一生产调用方 api/service/agent 的 stored-config.service 是该域跨端唯一读入口，6 处测试逐形态钉死。
   */
    resolveFromStorage(stored: unknown): StoredConfigHealth<AgentDefinition> {
        if (stored != null && typeof stored === "object" && !Array.isArray(stored) && !("schemaVersion" in stored)) {
            const record = stored as AgentDefinition;
            if (Coerce.nonEmptyText(record.name) != null && Guards.isRecord(record.prompts) && Array.isArray(record.prompts.persist) && Array.isArray(record.prompts.dynamic)) {
                return { status: "valid", value: { ...record, prompts: AgentPromptLayoutNormalize.normalizeDomain(record.prompts) } };
            }
        }
        return AgentDefinitionWire.assess(stored);
    },
} as const;
