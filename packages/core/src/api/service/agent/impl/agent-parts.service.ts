/**
 * Agent 域规则零件服务实现：对校验器 / 工具过滤 / run 与项目解析器的逐字转调面
 * （layer-exports-plan §3.2 agent 行 H1 §4-11~16）。YAML 编解码与内置工具名单
 * 探针已改 `@novel-master/core/common` 直接导出（AgentYamlCodec / BuiltinToolProbe），
 * 不再占端口成员。
 *
 * 行为不变口径：每个方法体是原零件成员的原样转调，参数原样、返回原对象、
 * 错误码与 Result 通道不变；活动计数是 core 模块级单例 tracker（进程内
 * 单例语义与两端原各自实例化等价），实例即 {@link agentActivityService}。
 *
 * @module api/service/agent/impl/agent-parts.service
 */

import { AgentDefinitionValidator, type AgentValidationError, type ValidateAgentDefinitionOptions } from "@/internal/domain/component/agent/validate-agent-definition.js";
import { AgentTools } from "@/internal/domain/manager/agent/resolve-agent-tools.manager.js";
import { AgentRunShared } from "@/internal/domain/manager/agent/agent-run-shared.manager.js";
import { AgentProjectResolver } from "@/internal/domain/manager/agent/resolve-agent-for-project.manager.js";
import { AgentActivityTracker } from "@/internal/domain/manager/agent/agent-activity-tracker.manager.js";
import { BuiltinToolProbe } from "@/api/common/agent/builtin-tool-probe.js";
import { ToolRegistry } from "@/internal/domain/component/tool/tool-registry.js";
import type { BuiltinToolContext } from "@/internal/domain/manager/tool/builtin-tool-context.manager.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import type { ResolvedAgentForProject } from "@/internal/domain/manager/agent/resolve-agent-for-project.manager.js";
import type { AgentRunRuntimePort } from "@/internal/domain/manager/agent/agent-run-shared.manager.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { AgentActivityService, AgentRulesService } from "../port/agent-parts.port.js";

/** Agent 规则零件服务：无状态转调面，进程内单例 {@link agentRulesService}。 */
export class DefaultAgentRulesService implements AgentRulesService {
    validateDefinition(def: AgentDefinition, options: ValidateAgentDefinitionOptions = {}): Promise<Result<void, AgentValidationError>> {
        return AgentDefinitionValidator.validate(def, options);
    }
    // 内部默认装配内置表（BuiltinToolProbe.registry）再按策略过滤；AgentTools.resolveRegistry 调用原样。
    resolveToolRegistry(definition: AgentDefinition, options?: { readonly depth?: number }): ToolRegistry<BuiltinToolContext> {
        return AgentTools.resolveRegistry(BuiltinToolProbe.registry(), definition, options);
    }
    resolveCurrentId(runtime: AgentRunRuntimePort, projectId?: string): Promise<Result<string | undefined, AppError>> {
        return AgentRunShared.resolveCurrentId(runtime, projectId);
    }
    resolveCurrentDefinition(runtime: AgentRunRuntimePort, projectId?: string): Promise<Result<{ agentId: string; definition: AgentDefinition }, AppError>> {
        return AgentRunShared.resolveCurrentDefinition(runtime, projectId);
    }
    resolveApplicationModelIdForRun(runtime: AgentRunRuntimePort, definition: AgentDefinition, sessionId?: string): Promise<Result<{ savedModelId: string; workspaceModelId: string }, AppError>> {
        return AgentRunShared.resolveApplicationModelIdForRun(runtime, definition, sessionId);
    }
    resolveForProject(runtime: AgentRunRuntimePort, projectId: string, sessionId: string): Promise<Result<ResolvedAgentForProject, AppError>> {
        return AgentProjectResolver.resolve(runtime, projectId, sessionId);
    }
}

/** Agent 规则零件服务单例：校验 / 工具过滤 / run 与项目解析。 */
export const agentRulesService: AgentRulesService = new DefaultAgentRulesService();

/** Agent 运行活动计数单例（core 模块级；进程内引用计数与订阅者集合唯一）。 */
export const agentActivityService: AgentActivityService = new AgentActivityTracker();
