/**
 * Agent 域规则零件服务实现：对 run 与项目解析器的逐字转调面
 * （layer-exports-plan §3.2 agent 行 H1 §4-11~16）。YAML 编解码与内置工具名单
 * 探针已收回 internal 零件层（AgentYamlCodec / BuiltinToolProbe →
 * internal/domain/component/agent），经 R1 编排成员与校验器内部自算触达，
 * 不再占端口成员。
 *
 * 行为不变口径：每个方法体是原零件成员的原样转调，参数原样、返回原对象、
 * 错误码与 Result 通道不变；活动计数是 core 模块级单例 tracker（进程内
 * 单例语义与两端原各自实例化等价），实例即 {@link agentActivityService}。
 *
 * @module api/service/agent/impl/agent-parts.service
 */

import { AgentRunShared } from "@/internal/domain/manager/agent/agent-run-shared.manager.js";
import { AgentProjectResolver } from "@/internal/domain/manager/agent/resolve-agent-for-project.manager.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import type { ResolvedAgentForProject } from "@/internal/domain/manager/agent/resolve-agent-for-project.manager.js";
import type { AgentRunDeps } from "@/internal/domain/manager/agent/agent-run-shared.manager.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { AgentRulesService } from "../port/agent-parts.port.js";

/** Agent 规则零件服务：无状态转调面，进程内单例 {@link agentRulesService}。 */
export class DefaultAgentRulesService implements AgentRulesService {
    resolveCurrentId(deps: AgentRunDeps, projectId?: string): Promise<Result<string | undefined, AppError>> {
        return AgentRunShared.resolveCurrentId(deps, projectId);
    }
    resolveCurrentDefinition(deps: AgentRunDeps, projectId?: string): Promise<Result<{ agentId: string; definition: AgentDefinition }, AppError>> {
        return AgentRunShared.resolveCurrentDefinition(deps, projectId);
    }
    resolveApplicationModelIdForRun(deps: AgentRunDeps, definition: AgentDefinition, sessionId?: string): Promise<Result<{ savedModelId: string; workspaceModelId: string }, AppError>> {
        return AgentRunShared.resolveApplicationModelIdForRun(deps, definition, sessionId);
    }
    resolveForProject(deps: AgentRunDeps, projectId: string, sessionId: string): Promise<Result<ResolvedAgentForProject, AppError>> {
        return AgentProjectResolver.resolve(deps, projectId, sessionId);
    }
}

/** Agent 规则零件服务单例：run 与项目解析。 */
export const agentRulesService: AgentRulesService = new DefaultAgentRulesService();

/** Agent 运行活动计数单例（core 模块级）：实例声明单源在 AgentActivityTracker 管理器文件（maintenance 域守卫注入同一实例，R11 服务不调服务），此处服务面转出、消费方导入路径不变。 */
export { agentActivityTracker as agentActivityService } from "@/internal/domain/manager/agent/agent-activity-tracker.manager.js";
