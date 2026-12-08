/**
 * Desktop renderer 对 `@novel-master/core/model/agent` 与 `@novel-master/core/service/agent` 的具名薄再导出。
 * 禁止 `export *`；禁止 AgentServiceFactory 等工厂。
 *
 * `AgentDefinition` 等完整定义类型在 assess IPC（Steps 11–12）后优先走 ipc-types DTO。
 */

export type { AgentDefinition, AgentDefinitionPatch } from "@novel-master/core/model/agent";

export { DEFAULT_SUBAGENT_DEFINITION, GENERAL_AGENT_ID, PENDING_RUN_ID } from "@novel-master/core/model/agent";
export { DefaultAgentRunLifecycleService } from "@novel-master/core/service/agent";
