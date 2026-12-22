/**
 * Desktop renderer 对 `@novel-master/core/model/agent` 与 `@novel-master/core/service/agent` 的具名薄再导出。
 * 禁止 `export *`；禁止 AgentServiceFactory 等工厂。
 *
 * `AgentDtoCodec` 住 config-forms/agent-dto-codec（X1 结构快照对 `shared/logic` 的 core 静态导入只放行
 * 翻译边界），这里再导出给 renderer 与 main 共用：IPC 传普通对象，编解码层负责 `Agent` 实体与 DTO 互转。
 */

import { CoreServices } from "@novel-master/core/registry";

export type { AgentDefinition, AgentDefinitionPatch, AgentLayer, AgentLocation } from "@novel-master/core/model/agent";

export { Agent, AgentDefault, DEFAULT_SUBAGENT_DEFINITION, GENERAL_AGENT_ID, PENDING_RUN_ID } from "@novel-master/core/model/agent";
export { AgentDtoCodec } from "../config-forms/agent-dto-codec.js";
// 登记表公开常驻行 runLifecycle（判定无状态），与 @shared/logic/chat 的常驻行转出同款。
export const DefaultAgentRunLifecycleService = CoreServices.get("agentRunLifecycleService");
