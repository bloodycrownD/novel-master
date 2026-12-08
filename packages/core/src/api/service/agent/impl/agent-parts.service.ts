/**
 * Agent 域规则零件服务实现：对校验器 / 编解码器 / 工具过滤 / run 与项目
 * 解析器的逐字转调面（layer-exports-plan §3.2 agent 行 H1 §4-11~16）。
 *
 * 行为不变口径：每个方法体是原零件成员的原样转调，参数原样、返回原对象、
 * 错误码与 Result 通道不变；活动计数是 core 模块级单例 tracker（进程内
 * 单例语义与两端原各自实例化等价），实例即 {@link agentActivityService}。
 *
 * @module api/service/agent/impl/agent-parts.service
 */

import { AgentDefinitionValidator, type AgentValidationError, type ValidateAgentDefinitionOptions } from "@/internal/domain/component/agent/validate-agent-definition.js";
import { AgentYamlCodec } from "@/internal/domain/component/agent/agent-yaml-codec.js";
import { AgentTools } from "@/internal/domain/manager/agent/resolve-agent-tools.manager.js";
import { AgentRunShared } from "@/internal/domain/manager/agent/agent-run-shared.manager.js";
import { AgentProjectResolver } from "@/internal/domain/manager/agent/resolve-agent-for-project.manager.js";
import { AgentActivityTracker } from "@/internal/domain/manager/agent/agent-activity-tracker.manager.js";
import { ToolRegistry } from "@/internal/domain/component/tool/tool-registry.js";
import { BuiltinTools } from "@/internal/domain/manager/tool/register-builtin-tools.manager.js";
import type { BuiltinToolContext } from "@/internal/domain/manager/tool/builtin-tool-context.manager.js";
import type { AgentDefinition } from "@/internal/domain/model/agent/agent-definition.js";
import type { ResolvedAgentForProject } from "@/internal/domain/manager/agent/resolve-agent-for-project.manager.js";
import type { AgentRunRuntimePort } from "@/internal/domain/manager/agent/agent-run-shared.manager.js";
import type { AppError } from "@/internal/errors/app-error.js";
import type { Result } from "@/internal/errors/either.js";
import type { AgentActivityService, AgentRulesService } from "../port/agent-parts.port.js";

/** 内置工具探针装配：同序 new + BuiltinTools.register（原 ToolRegistryFactory.createWithBuiltins 逐字平移，名单探针与策略过滤共用）。 */
function builtinToolProbe(): ToolRegistry<BuiltinToolContext> {
    const registry = new ToolRegistry<BuiltinToolContext>();
    BuiltinTools.register(registry);
    return registry;
}

/** Agent 规则零件服务：无状态转调面，进程内单例 {@link agentRulesService}。 */
export class DefaultAgentRulesService implements AgentRulesService {
    validateDefinition(def: AgentDefinition, options: ValidateAgentDefinitionOptions = {}): Promise<Result<void, AgentValidationError>> {
        return AgentDefinitionValidator.validate(def, options);
    }
    encodeYaml(def: AgentDefinition): Result<string, AppError> {
        return AgentYamlCodec.encode(def);
    }
    decodeYaml(yaml: string): Result<AgentDefinition, AppError> {
        return AgentYamlCodec.decode(yaml);
    }
    builtinToolNames(): string[] {
        return builtinToolProbe().list();
    }
    // 内部默认装配内置表（builtinToolProbe）再按策略过滤；AgentTools.resolveRegistry 调用原样。
    resolveToolRegistry(definition: AgentDefinition, options?: { readonly depth?: number }): ToolRegistry<BuiltinToolContext> {
        return AgentTools.resolveRegistry(builtinToolProbe(), definition, options);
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

/** Agent 规则零件服务单例：校验 / 编解码 / 工具过滤 / run 与项目解析。 */
export const agentRulesService: AgentRulesService = new DefaultAgentRulesService();

/** Agent 运行活动计数单例（core 模块级；进程内引用计数与订阅者集合唯一）。 */
export const agentActivityService: AgentActivityService = new AgentActivityTracker();
