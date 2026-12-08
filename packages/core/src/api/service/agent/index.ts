/**
 * agent 域服务出口（`@novel-master/core/service/agent`）：registry 端口与
 * agent run 编排链（layer-exports-plan §3.2 agent 行 svc + H1 段）。
 *
 * 已归位撤出：Validator / YamlCodec / AgentTools / AgentRunShared /
 * Resolver / Tracker（§4-11~16，经 agentRulesService / agentActivityService
 * 转调）；AGENT_RUN_RESOLVE_KEYS 随 §4-14 端口同居转出。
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
export type { AgentStoredConfigService, StoredConfigInvalidCode, StoredConfigHealth } from "./port/stored-config.port.js";
export { agentStoredConfigService } from "./impl/stored-config.service.js";
export type { AgentTurnScope } from "./port/agent-turn.port.js";
export { DefaultAgentRunLifecycleService } from "./impl/agent-run-lifecycle.service.js";
export { agentRulesService, agentActivityService } from "./impl/agent-parts.service.js";
