/**
 * agent 域数据契约出口（`@novel-master/core/model/agent`）：智能体定义类型、
 * run 结果类型与域常量 / 哨兵字面量（layer-exports-plan §3.2 agent 行）。
 *
 * @module api/model/agent
 */

export { Agent } from "./agent.js";
export type { AgentLayer, AgentLocation, AgentPatch, AgentQueryParams } from "./agent.js";
export type { AgentDefinition, AgentDefinitionPatch, AgentToolPolicy, AgentMode } from "./agent-definition.js";
export { agentDefinitionSchema } from "./agent-definition.schema.js";
export { AgentDefinitionWire } from "./agent-definition-wire.js";
export { AgentDefault } from "./agent-default.js";
export { AgentPaths } from "./agent-paths.js";
export { AgentPromptLayoutValidator } from "./agent-prompt-layout.validator.js";
export type { PromptLayoutError } from "./agent-prompt-layout.validator.js";
export type { AgentRunResult } from "./agent-run-result.js";
export { UserInput } from "./user-input.js";
export type { UserInputAttachment } from "./user-input.js";
export { PreludeCancelledRunResult } from "./agent-run-result.js";
export { DEFAULT_SUBAGENT_DEFINITION, GENERAL_AGENT_ID } from "./general-agent.js";
export { PENDING_RUN_ID } from "./pending-run-id.js";
export { AgentPickerRows } from "./picker-rows.js";
export type { AgentPickerRow } from "./picker-rows.js";
export type { StoredConfigAssessment, StoredConfigInvalidCode } from "./stored-config-assessment.js";
export type { StoredConfigHealth } from "./stored-config-health.js";
export { AGENT_LIST_LABELS, STORED_CONFIG_LABELS, StoredConfigLabels } from "./stored-config-labels.js";
export type { StoredConfigLabelDescriptors } from "./stored-config-labels.js";
export { AgentText } from "./agent-text.js";
export { AgentYamlCodec } from "./agent-yaml-codec.js";
