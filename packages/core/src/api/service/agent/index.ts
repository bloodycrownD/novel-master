/**
 * agent 域服务出口（`@novel-master/core/service/agent`）：registry 端口与
 * agent run 编排链（layer-exports-plan §3.2 agent 行 svc + H1 段）。
 *
 * 已归位撤出：Validator / YamlCodec / AgentTools / AgentRunShared /
 * Resolver / Tracker（§4-11~16，经 AgentRulesService / AgentActivityService
 * 端口转调）；AGENT_RUN_RESOLVE_KEYS 真源下沉 manager 层（R16），本出口同居转出。
 * 对象装配：模块级单例 agentRulesService / agentActivityService /
 * DefaultAgentRunLifecycleService 出口删除——实例改经登记表行取
 * （agentRules / agentActivity / 内部行 runLifecycle），本出口只转类型与类。
 * R1 编排成员（createBlank / exportYaml / importYaml / pickerRows）与
 * assessStoredConfig / storedConfigLabels / defaultDefinition / validatePromptLayout /
 * resolveSessionAgentMeta 落 AgentRegistryService 端口（实现宿主 AgentRegistryManager），
 * 两端各写的编排与 `@novel-master/core/common` 五件直接导出随本轮收回核心。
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
export type { AgentPickerRow } from "@/api/model/agent/picker-rows.js";
export type { SessionAgentMeta } from "@/api/model/agent/session-agent-meta.js";
export type { StoredConfigAssessment } from "@/api/model/agent/stored-config-assessment.js";
export type { StoredConfigLabelDescriptors } from "@/api/model/agent/stored-config-labels.js";
export type { AgentTurnScope, AgentTurnDeps, AgentTurnService, RunAgentTurnOptions } from "./port/agent-turn.port.js";
export { DefaultAgentRunLifecycleServiceImpl } from "./impl/agent-run-lifecycle.service.js";
export { DefaultAgentRulesService } from "./impl/agent-parts.service.js";
// mapResolveError：原 AgentServiceFactory.mapResolveError 静态成员随工厂目录退役，
// 改本出口转出（desktop 的 OrThrow 包装按名消费，签名与契约不变）。
export { mapResolveError } from "./impl/run-agent-turn.service.js";
