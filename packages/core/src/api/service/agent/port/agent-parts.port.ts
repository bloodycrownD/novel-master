/**
 * Agent 域规则零件服务端口：定义校验 / YAML 编解码 / 工具名单过滤 /
 * run 解析语义 / 项目解析与进程内活动计数（layer-exports-plan §3.2 agent 行
 * H1 §4-11~16）。零件本体住 internal，经本端口同名方法转调，不再从出口转出。
 *
 * @module api/service/agent/port/agent-parts.port
 */

import type { AgentDefinition } from "@/internal/domain/model/agent/agent-definition.js";
import type { ToolRegistry } from "@/internal/domain/component/tool/tool-registry.js";
import type { BuiltinToolContext } from "@/internal/domain/manager/tool/builtin-tool-context.manager.js";
import type { ValidateAgentDefinitionOptions, AgentValidationError } from "@/internal/domain/component/agent/validate-agent-definition.js";
import type { ResolvedAgentForProject } from "@/internal/domain/manager/agent/resolve-agent-for-project.manager.js";
import type { AgentRunRuntimePort } from "@/internal/domain/manager/agent/agent-run-shared.manager.js";
import type { AppError } from "@/internal/errors/app-error.js";
import type { Result } from "@/internal/errors/either.js";
import type { ErrorKey } from "@/internal/errors/error-codes.js";

/** run 解析链的已知失败集合（AGENT_NOT_CONFIGURED / AGENT_NOT_FOUND / AGENT_MODEL_NOT_SET / AGENT_REFERENCED_NOT_FOUND）；随本端口同居转出。 */
export const AGENT_RUN_RESOLVE_KEYS: ReadonlySet<ErrorKey> = new Set<ErrorKey>(["AGENT_NOT_CONFIGURED", "AGENT_NOT_FOUND", "AGENT_MODEL_NOT_SET", "AGENT_REFERENCED_NOT_FOUND"]);

/**
 * Agent 规则零件服务契约：对校验器 / 编解码器 / 工具过滤 / run 与项目
 * 解析器的逐字转调；错误码与 Result 通道与原零件一致。
 */
export interface AgentRulesService {
    /** 写入门禁校验（AGENT_INVALID_SCHEMA / AGENT_INVALID_TOOL_POLICY / AGENT_INVALID_MODEL）。 */
    validateDefinition(def: AgentDefinition, options?: ValidateAgentDefinitionOptions): Promise<Result<void, AgentValidationError>>;
    /** Agent 定义编码为 YAML wire（wire 格式不变）。 */
    encodeYaml(def: AgentDefinition): Result<string, AppError>;
    /** YAML wire 解码为 Agent 定义（schema 校验通道不变）。 */
    decodeYaml(yaml: string): Result<AgentDefinition, AppError>;
    /** 内置工具名单探针：装配内置工具表后 list（同序 new ToolRegistry + BuiltinTools.register，名单与顺序不变）。 */
    builtinToolNames(): string[];
    /** 按 agent 工具策略过滤内置工具 registry（内部默认装配内置表；名单与顺序不变）。 */
    resolveToolRegistry(definition: AgentDefinition, options?: { readonly depth?: number }): ToolRegistry<BuiltinToolContext>;
    /** 从 state 或 registry 回落解析当前 agentId（projectId 缺省只看全局层）。 */
    resolveCurrentId(runtime: AgentRunRuntimePort, projectId?: string): Promise<Result<string | undefined, AppError>>;
    /** 解析当前 agent 定义；未配置 / 找不到沿 `Result.err` 回传。 */
    resolveCurrentDefinition(runtime: AgentRunRuntimePort, projectId?: string): Promise<Result<{ agentId: string; definition: AgentDefinition }, AppError>>;
    /** 解析对话 Agent 的 savedModelId（agent pin → session 覆盖）。 */
    resolveApplicationModelIdForRun(runtime: AgentRunRuntimePort, definition: AgentDefinition, sessionId?: string): Promise<Result<{ savedModelId: string; workspaceModelId: string }, AppError>>;
    /** 会话级 agentId → registry 取 definition（两层解析；失败收 AGENT_REFERENCED_NOT_FOUND）。 */
    resolveForProject(runtime: AgentRunRuntimePort, projectId: string, sessionId: string): Promise<Result<ResolvedAgentForProject, AppError>>;
}

/**
 * Agent 运行活动计数契约：备份 / 云同步等操作须在 Agent 空闲时执行。
 * 实现是进程内单例 tracker（引用计数 + 订阅者集合在 core 单例内，与两端
 * 原各自实例化的单实例语义等价）。
 */
export interface AgentActivityService {
    /** 订阅运行状态变化；返回取消订阅函数。 */
    subscribe(listener: (active: boolean) => void): () => void;
    /** 运行开始：计数 +1，0→1 时通知订阅者。 */
    increment(): void;
    /** 运行结束：计数 -1（已归零时幂等忽略），1→0 时通知订阅者。 */
    decrement(): void;
    /** 直接覆盖运行标记（迁移期兼容：true→1，false→0）；状态变化时通知。 */
    setActive(active: boolean): void;
    /** 是否正在运行。 */
    isActive(): boolean;
}
