/**
 * agent 域数据契约出口（`@novel-master/core/model/agent`）：智能体定义类型、
 * run 结果类型与域常量 / 哨兵字面量（layer-exports-plan §3.2 agent 行）。
 *
 * @module api/model/agent
 */

export type { AgentDefinition, AgentDefinitionPatch, AgentToolPolicy, AgentMode } from "./agent-definition.js";
export type { AgentRunResult } from "./agent-run-result.js";
export { DEFAULT_SUBAGENT_DEFINITION, GENERAL_AGENT_ID } from "./general-agent.js";
export { PENDING_RUN_ID } from "./pending-run-id.js";
export type { AgentPickerRow } from "./picker-rows.js";
export type { SessionAgentMeta } from "./session-agent-meta.js";
export type { StoredConfigAssessment, StoredConfigInvalidCode } from "./stored-config-assessment.js";
export type { StoredConfigLabelDescriptors } from "./stored-config-labels.js";
