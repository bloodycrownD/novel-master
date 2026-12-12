/**
 * Agent 域规则零件服务端口：run 解析语义 /
 * 项目解析与进程内活动计数（layer-exports-plan §3.2 agent 行
 * H1 §4-11~16）。零件本体住 internal，经本端口同名方法转调，不再从出口转出
 * （YAML 编解码与内置工具名单探针已收回 internal/domain/component/agent 零件层）。
 *
 * @module api/service/agent/port/agent-parts.port
 */

import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import type { ResolvedAgentForProject } from "@/internal/domain/manager/agent/resolve-agent-for-project.manager.js";
import { AGENT_RUN_RESOLVE_KEYS } from "@/internal/domain/manager/agent/agent-run-shared.manager.js";
import type { AgentRunDeps } from "@/internal/domain/manager/agent/agent-run-shared.manager.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";

/** run 解析链的已知失败集合：真源已随 R16 下沉 manager 层（agent-run-shared），本端口同居转出。 */
export { AGENT_RUN_RESOLVE_KEYS };

/**
 * Agent 域规则零件服务契约：对 run 解析与项目解析器的逐字转调；
 * 错误码与 Result 通道与原零件一致。
 */
export interface AgentRulesService {
    /** 从 state 或 registry 回落解析当前 agentId（projectId 缺省只看全局层）。 */
    resolveCurrentId(deps: AgentRunDeps, projectId?: string): Promise<Result<string | undefined, AppError>>;
    /** 解析当前 agent 定义；未配置 / 找不到沿 `Result.err` 回传。 */
    resolveCurrentDefinition(deps: AgentRunDeps, projectId?: string): Promise<Result<{ agentId: string; definition: AgentDefinition }, AppError>>;
    /** 解析对话 Agent 的 savedModelId（agent pin → session 覆盖）。 */
    resolveApplicationModelIdForRun(deps: AgentRunDeps, definition: AgentDefinition, sessionId?: string): Promise<Result<{ savedModelId: string; workspaceModelId: string }, AppError>>;
    /** 会话级 agentId → registry 取 definition（两层解析；失败收 AGENT_REFERENCED_NOT_FOUND）。 */
    resolveForProject(deps: AgentRunDeps, projectId: string, sessionId: string): Promise<Result<ResolvedAgentForProject, AppError>>;
}

/**
 * Agent 运行活动计数契约：备份 / 云同步等操作须在 Agent 空闲时执行。
 * 实现逐方法转调常驻内部行 agentActivityTracker（引用计数 + 订阅者集合跨
 * install 换代保留，与原进程级单例语义一致）实例经登记表 agentActivity 行取。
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
