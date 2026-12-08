/**
 * Agent turn 服务端口（layer-exports-plan §4-10 H1）：签名与现
 * AgentTurnService（原 AgentTurnRunner）静态成员逐字一致——apps（mobile
 * agent-run port、desktop agent-run service）经 AgentServiceFactory 取实例
 * 调用；方法体与 runtime 端口字段、事件副作用顺序不动。AgentTurnScope 随
 * 本端口转出（§3.2 agent 行）。
 *
 * @module api/service/agent/port/agent-turn
 */

import type { AppError } from "@/internal/errors/app-error.js";
import type { Result } from "@/internal/errors/either.js";
import type { AgentRunResult } from "@/internal/domain/model/agent/agent-run-result.js";
import type { AgentTurnRuntimePort, RunAgentTurnOptions } from "../impl/run-agent-turn.service.js";

/** 一次 agent 对话回合的定位（项目 + 会话）。 */
export interface AgentTurnScope {
    readonly projectId: string;
    readonly sessionId: string;
}

/** Agent turn 服务（App 发送编排入口；实现即 run-agent-turn.service 本体）。 */
export interface AgentTurnService {
    /**
     * Append 一条 user 消息（可选）并跑 agent loop（经 eventBus 流式）。
     * 失败沿 `Result.err` 交回；事件副作用顺序（含前奏期 FAILED('') 补发）
     * 与实现本体逐位一致。
     */
    run(runtime: AgentTurnRuntimePort, scope: AgentTurnScope, userContent: string, options?: RunAgentTurnOptions): Promise<Result<AgentRunResult, AppError>>;
    /**
     * resolve 链失败转码（Result → throw 边界 adapter）：desktop 的 `OrThrow`
     * 包装消费方保持 throw 契约。
     */
    mapResolveError<T>(fn: () => Promise<Result<T, AppError>>): Promise<T>;
}
