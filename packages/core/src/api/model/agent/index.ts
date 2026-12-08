/**
 * agent 域数据契约出口（`@novel-master/core/model/agent`）：智能体定义类型、
 * run 结果类型与域常量 / 哨兵字面量（layer-exports-plan §3.2 agent 行）。
 *
 * @module api/model/agent
 */

export type { AgentDefinition, AgentDefinitionPatch, AgentToolPolicy } from "@/internal/domain/model/agent/agent-definition.js";
export type { AgentRunResult } from "@/internal/domain/model/agent/agent-run-result.js";
export { DEFAULT_SUBAGENT_DEFINITION, GENERAL_AGENT_ID } from "@/internal/domain/model/agent/general-agent.js";
export { PENDING_RUN_ID } from "@/internal/domain/component/agent/agent-run-lifecycle-helpers.js";
