/**
 * 存储配置有效性服务端口（`@novel-master/core/service/agent`）：agent 配置
 * wire 健康判定、默认定义构建与失效文案标签（layer-exports-plan §3.2 尾
 * stored-config-validity 行 H1 §4-33）。判定与构建零件经本端口逐字转调，
 * 标签表以同一引用转出；类型随端口同居。
 *
 * @module api/service/agent/port/stored-config.port
 */

import type { AgentDefinition } from "@/internal/domain/model/agent/agent-definition.js";
import type { StoredConfigInvalidCode, StoredConfigHealth } from "@/internal/domain/component/agent/stored-config-validity/types.js";
import type { STORED_CONFIG_LABELS, AGENT_LIST_LABELS } from "@/internal/domain/component/agent/stored-config-validity/labels.js";
import type { CoreMessageDescriptor } from "@/internal/i18n/keys.js";

/**
 * 存储配置有效性服务契约：wire 健康判定与恢复辅助。
 *
 * 实现是对 `component/agent/stored-config-validity` 零件的逐字转调；
 * 健康判定分类（outdated_version / broken_wire / removed_feature）与
 * 文案 descriptor 逐位不变。
 */
export interface AgentStoredConfigService {
    /** 将智能体配置 wire 判定为 valid / invalid（同一判定函数）。 */
    storedConfigHealth(raw: unknown): StoredConfigHealth<AgentDefinition>;
    /** 从存储读取智能体定义：支持 wire 文档与已解析的领域对象（同一判定函数）。 */
    storedConfigHealthFromStorage(stored: unknown): StoredConfigHealth<AgentDefinition>;
    /** 用与「新建空白 Agent」相同的默认 prompts / runtime 构建定义，保留显示名称（同一构建函数）。 */
    buildDefaultAgentDefinition(name: string): AgentDefinition;
    /** 失效原因 → 用户可读说明 descriptor（同一映射函数）。 */
    storedConfigInvalidReason(code: StoredConfigInvalidCode): CoreMessageDescriptor;
    /** 存储配置失效面板与操作按钮文案表（同一引用）。 */
    readonly storedConfigLabels: typeof STORED_CONFIG_LABELS;
    /** Agent 列表文案表（同一引用）。 */
    readonly agentListLabels: typeof AGENT_LIST_LABELS;
}

/** 存储配置失效原因分类（用户可见文案由 labels 映射）；随端口同居转出。 */
export type { StoredConfigInvalidCode, StoredConfigHealth };
