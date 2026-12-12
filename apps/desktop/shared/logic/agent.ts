/**
 * Desktop renderer 对 `@novel-master/core/model/agent` 与 `@novel-master/core/service/agent` 的具名薄再导出。
 * 禁止 `export *`；禁止 AgentServiceFactory 等工厂。
 *
 * `AgentDefinition` 等完整定义类型在 assess IPC（Steps 11–12）后优先走 ipc-types DTO。
 */

export type { AgentDefinition, AgentDefinitionPatch } from "@novel-master/core/model/agent";

export { DEFAULT_SUBAGENT_DEFINITION, GENERAL_AGENT_ID, PENDING_RUN_ID } from "@novel-master/core/model/agent";
// 对象装配：原出口模块级单例 DefaultAgentRunLifecycleService 删除（不许模块级导出
// 实例），实例改经登记表内部行 runLifecycle 取（应用侧取不到）。本出口转出无状态
// 实现类，renderer 消费点自行现造（判定纯规则，与常驻行行为一致）。
export { DefaultAgentRunLifecycleServiceImpl } from "@novel-master/core/service/agent";
