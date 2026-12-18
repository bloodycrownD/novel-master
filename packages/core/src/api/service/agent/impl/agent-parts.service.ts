/**
 * Agent 域规则零件服务实现：对 run 与项目解析器的逐字转调面
 * （layer-exports-plan §3.2 agent 行 H1 §4-11~16）。YAML 编解码与内置工具名单
 * 探针已收回 internal（AgentYamlCodec → internal/domain/component/agent，
 * 内置名单 BuiltinTools.names → internal/domain/manager/tool），
 * 经 R1 编排成员与校验器触达，不再占端口成员。
 *
 * 行为不变口径：每个方法体是原零件成员的原样转调，参数原样、返回原对象、
 * 错误码与 Result 通道不变。模块级单例 agentRulesService 随对象装配退役
 * （登记表 agentRules 行取本类实例）；活动计数服务见 agent-activity.service
 * （逐方法转调内部行 agentActivityTracker，登记表 agentActivity 行）。
 *
 * @module api/service/agent/impl/agent-parts.service
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import type { ResolvedAgentForProject } from "@/internal/domain/manager/agent/resolve-agent-for-project.manager.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { AgentRulesService } from "../port/agent-parts.port.js";

/** Agent 规则零件服务：无状态转调面（实例经登记表 agentRules 行取；本体经内部行 agentRunShared / agentProjectResolver 取，依赖束随拍板②退役）。 */
export class DefaultAgentRulesService implements AgentRulesService {
    resolveCurrentId(projectId?: string): Promise<Result<string | undefined, AppError>> {
        return CoreContainer.get("agentRunShared").resolveCurrentId(projectId);
    }
    resolveCurrentDefinition(projectId?: string): Promise<Result<{ agentId: string; definition: AgentDefinition }, AppError>> {
        return CoreContainer.get("agentRunShared").resolveCurrentDefinition(projectId);
    }
    resolveApplicationModelIdForRun(definition: AgentDefinition, sessionId?: string): Promise<Result<{ savedModelId: string; workspaceModelId: string }, AppError>> {
        return CoreContainer.get("agentRunShared").resolveApplicationModelIdForRun(definition, sessionId);
    }
    resolveForProject(projectId: string, sessionId: string): Promise<Result<ResolvedAgentForProject, AppError>> {
        return CoreContainer.get("agentProjectResolver").resolve(projectId, sessionId);
    }
}
