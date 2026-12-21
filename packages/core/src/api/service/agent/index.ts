/**
 * agent 域服务出口（`@novel-master/core/service/agent`）：AgentService 端口、
 * run 编排端口与模型 / 文案类型。
 *
 * @module api/service/agent
 */

export type { AgentService } from "./port/agent.port.js";
export type { Agent, AgentLayer, AgentLocation, AgentPatch, AgentQueryParams } from "@/api/model/agent/agent.js";
export type { AgentDefinition, AgentMode } from "@/api/model/agent/agent-definition.js";
export type {
    AgentRunLifecycleService,
    ShouldApplyTranscriptReloadOptions,
} from "./port/agent-run-lifecycle.port.js";
export type { AgentRulesService, AgentActivityService } from "./port/agent-parts.port.js";
export { AGENT_RUN_RESOLVE_KEYS } from "./port/agent-parts.port.js";
export type { StoredConfigInvalidCode, StoredConfigHealth } from "@/api/model/agent/stored-config-health.js";
export type { AgentPickerRow } from "@/api/model/agent/picker-rows.js";
export type { SessionAgentMeta } from "@/api/model/agent/session-agent-meta.js";
export type { StoredConfigAssessment } from "@/api/model/agent/stored-config-assessment.js";
export type { StoredConfigLabelDescriptors } from "@/api/model/agent/stored-config-labels.js";
export type { AgentTurnScope, AgentTurnDeps, AgentTurnService, RunAgentTurnOptions } from "./port/agent-turn.port.js";
export { mapResolveError } from "./impl/run-agent-turn.service.js";
