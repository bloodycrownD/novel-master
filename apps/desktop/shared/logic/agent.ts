/**
 * Desktop renderer 对 `@novel-master/core/model/agent` 与 `@novel-master/core/service/agent` 的具名薄再导出。
 * 禁止 `export *`；禁止 AgentServiceFactory 等工厂。
 *
 * `AgentDefinition` 等完整定义类型在 assess IPC（Steps 11–12）后优先走 ipc-types DTO。
 */

import { CoreServices } from "@novel-master/core/registry";

export type { AgentDefinition, AgentDefinitionPatch } from "@novel-master/core/model/agent";

export { DEFAULT_SUBAGENT_DEFINITION, GENERAL_AGENT_ID, PENDING_RUN_ID } from "@novel-master/core/model/agent";
// 对象装配：原出口模块级单例 DefaultAgentRunLifecycleService 删除（不许模块级导出
// 实例），实例改经登记表公开常驻行 runLifecycle 取（复核整改由内部行升公开行，
// 主代理裁决；判定无状态，行为与原进程级单例一致），与 @shared/logic/chat 的
// annotateDraft / chatParts 常驻行转出同款改道。
export const DefaultAgentRunLifecycleService = CoreServices.get("runLifecycle");
