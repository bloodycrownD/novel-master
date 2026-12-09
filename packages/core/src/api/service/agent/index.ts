/**
 * agent 域服务出口（`@novel-master/core/service/agent`）：registry 端口与
 * agent run 编排链（layer-exports-plan §3.2 agent 行 svc + H1 段）。
 *
 * 已归位撤出：Validator / YamlCodec / AgentTools / AgentRunShared /
 * Resolver / Tracker（§4-11~16，经 agentRulesService / agentActivityService
 * 转调）；AGENT_RUN_RESOLVE_KEYS 随 §4-14 端口同居转出。存储配置有效性服务
 * （§4-33 H1）已整体撤出——纯零件改 `@novel-master/core/common` 直接导出
 * （AgentDefinitionWire / DefaultAgentDefinition / StoredConfigLabels /
 * STORED_CONFIG_LABELS / AGENT_LIST_LABELS），wire 健康类型随本出口转出。
 *
 * @module api/service/agent
 */

export type { AgentRegistryService } from "./port/agent-registry.port.js";
export type {
    AgentRunLifecycleService,
    ShouldApplyTranscriptReloadOptions,
} from "./port/agent-run-lifecycle.port.js";
export type { AgentRulesService, AgentActivityService } from "./port/agent-parts.port.js";
export { AGENT_RUN_RESOLVE_KEYS } from "./port/agent-parts.port.js";
export type { StoredConfigInvalidCode, StoredConfigHealth } from "@/internal/domain/component/agent/stored-config-validity/types.js";
export type { AgentTurnScope, AgentTurnDeps, AgentTurnService, RunAgentTurnOptions } from "./port/agent-turn.port.js";
export { DefaultAgentRunLifecycleService } from "./impl/agent-run-lifecycle.service.js";
export { agentRulesService, agentActivityService } from "./impl/agent-parts.service.js";
