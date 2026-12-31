/**
 * 智能体配置 wire 有效性判定。
 *
 * 格式解码只做结构解析，decode 成功后本零件显式补布局校验（model 同层直调）。
 *
 * @module api/model/agent/agent-definition-wire
 */

import { Coerce } from "@/api/common/util/coerce.js";
import { Guards } from "@/api/common/util/guards.js";
import { agentDefinitionSchema } from "./agent-definition.schema.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import { AgentPromptLayoutNormalize } from "./normalize-agent-prompt-layout.js";
import { AgentPromptLayoutValidator } from "./agent-prompt-layout.validator.js";
import type { StoredConfigHealth } from "./stored-config-health.js";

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
        // 两条失败通道都归 invalid，分类关键词与 message 透传规则不变：
        // ① 结构解码的 `Result.err`；② 其后的布局校验失败。
        const decoded = agentDefinitionSchema.decode(raw);
        if (!decoded.ok) {
            const message = decoded.error.message;
            const code = REMOVED_FEATURE_KEYWORDS.some((keyword) => message.includes(keyword)) ? "removed_feature" : "broken_wire";
            return { status: "invalid", code, message };
        }
        // 布局错误不含 removed-feature 关键词，归 broken_wire。
        const layout = AgentPromptLayoutValidator.validate(decoded.value.prompts);
        if (!layout.ok) {
            const message = layout.error.message;
            const code = REMOVED_FEATURE_KEYWORDS.some((keyword) => message.includes(keyword)) ? "removed_feature" : "broken_wire";
            return { status: "invalid", code, message };
        }
        return { status: "valid", value: decoded.value };
    },

    /**
     * 从存储读取智能体定义：支持 wire 文档与已解析的领域对象。
     *
     * 存储读出的领域形态（`prompts.persist` 为数组）不可直接走 wire 判定。
     *
     * nm-style: keep-public — 存储双形态甄别判据（无 schemaVersion ∧ name/prompts 形状齐全即领域对象，否则回落 wire assess）由本方法承载，供核心服务与两端统一判读。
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
