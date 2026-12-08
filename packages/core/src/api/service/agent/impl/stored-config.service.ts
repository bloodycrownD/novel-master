/**
 * 存储配置有效性服务实现：对 `component/agent/stored-config-validity`
 * 零件的逐字转调面（layer-exports-plan §3.2 尾 H1 §4-33）。
 *
 * 行为不变口径：判定 / 构建 / 文案映射是原零件成员的原样转调（入参原样、
 * 返回对象逐位不变）；两张标签表即零件本体同一引用。
 *
 * @module api/service/agent/impl/stored-config.service
 */

import { AgentDefinitionWire } from "@/internal/domain/component/agent/stored-config-validity/assess-agent-definition-wire.js";
import { DefaultAgentDefinition } from "@/internal/domain/component/agent/stored-config-validity/build-default-agent-definition.js";
import { StoredConfigLabels, STORED_CONFIG_LABELS, AGENT_LIST_LABELS } from "@/internal/domain/component/agent/stored-config-validity/labels.js";
import type { AgentDefinition } from "@/internal/domain/model/agent/agent-definition.js";
import type { StoredConfigInvalidCode, StoredConfigHealth } from "@/internal/domain/component/agent/stored-config-validity/types.js";
import type { CoreMessageDescriptor } from "@/internal/i18n/keys.js";
import type { AgentStoredConfigService } from "../port/stored-config.port.js";

/** 存储配置有效性服务：无状态转调面，进程内单例 {@link agentStoredConfigService}。 */
export class DefaultAgentStoredConfigService implements AgentStoredConfigService {
    storedConfigHealth(raw: unknown): StoredConfigHealth<AgentDefinition> {
        return AgentDefinitionWire.assess(raw);
    }
    storedConfigHealthFromStorage(stored: unknown): StoredConfigHealth<AgentDefinition> {
        return AgentDefinitionWire.resolveFromStorage(stored);
    }
    buildDefaultAgentDefinition(name: string): AgentDefinition {
        return DefaultAgentDefinition.build(name);
    }
    storedConfigInvalidReason(code: StoredConfigInvalidCode): CoreMessageDescriptor {
        return StoredConfigLabels.invalidReason(code);
    }
    readonly storedConfigLabels = STORED_CONFIG_LABELS;
    readonly agentListLabels = AGENT_LIST_LABELS;
}

/** 存储配置有效性服务单例：wire 健康判定 / 默认定义构建 / 失效文案标签。 */
export const agentStoredConfigService: AgentStoredConfigService = new DefaultAgentStoredConfigService();
