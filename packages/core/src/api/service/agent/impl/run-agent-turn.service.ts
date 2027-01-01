/**
 * 聊天发送服务：三端发送入口的薄门面。
 *
 * 一轮运行的完整链路（用户消息落库、前奏、运行器调用、子代理派生、失败收口）住内部行 agentTurnManager，
 * 本类只把发送选项原样交给它。运行生命周期的受理门禁、状态机、写通、水合逐方法转调 run 单元管理器，
 * 两端的占用标签与运行仓储经本端口读。
 *
 * 契约：
 * - App `attachments` 入参仅 `source===attach` 生效；误传的 `user_ops` 预览一律丢弃；
 *   `@` 扫描仍由 Core 合并；禁止 composer status 原样当 payload。
 * - workplace 不走附件通道：每轮按条目规则直接评估，常驻前缀注入。
 *
 * @module api/service/agent/impl/run-agent-turn.service
 */

import type {StreamFinalRateSnapshot} from "@/api/model/chat/stream-final-rate.js";
import type {AgentRunResult} from "@/api/model/agent/agent-run-result.js";
import {AppError} from "@/api/common/errors/app-error.js";
import {Result} from "@/api/common/errors/result.js";
import {InFlightRequest} from "@/api/common/cancel/in-flight-request.js";
import type {RunAgentTurnOptions} from "@/api/model/agent/run-agent-turn-options.js";
import type {AgentTurnService} from "../port/agent-turn.port.js";
import {CoreContainer} from "@/api/registry/core-container.js";
import type {AgentTurnManager} from "@/internal/domain/manager/agent/agent-turn.manager.js";
import type {SessionRunHydration} from "@/internal/domain/manager/session-run-state/session-run-unit.manager.js";
import type {SessionRunState, SessionRunStateSettleInput} from "@/api/model/session-run-state/session-run-state.js";

// nm-style: keep-tmp-rule — 文件名 run-agent-turn 的 run 是动作词，导出是装配函数与类型，不为文件名另造假导出。
export class AgentTurnServiceImpl implements AgentTurnService {
    // —— 依赖取值属性 ——

    private get agentTurnManager(): AgentTurnManager { return CoreContainer.get("agentTurnManager"); }
    private get runUnitManager() { return CoreContainer.get("sessionRunUnitManager"); }

    async run(sessionId: string, userContent: string, options?: RunAgentTurnOptions): Promise<Result<AgentRunResult, AppError>> {
        return InFlightRequest.completedValue(this.agentTurnManager.run(sessionId, userContent, options));
    }

    isRunActive(sessionId: string): boolean {
        return this.agentTurnManager.isRunActive(sessionId);
    }

    abortRun(sessionId: string): Promise<Result<void, AppError>> {
        return this.agentTurnManager.abortRun(sessionId);
    }

    canAcceptRun(sessionId: string): boolean {
        return this.runUnitManager.canAcceptRun(sessionId);
    }

    acceptRun(sessionId: string): void {
        this.runUnitManager.acceptRun(sessionId);
    }

    isRunStateActive(sessionId: string): boolean {
        return this.runUnitManager.isRunStateActive(sessionId);
    }

    markRunStarted(sessionId: string): void {
        this.runUnitManager.markRunStarted(sessionId);
    }

    beginRunWriteThrough(sessionId: string): void {
        this.runUnitManager.beginRunWriteThrough(sessionId);
    }

    recordRunState(state: SessionRunState): void {
        this.runUnitManager.recordRunState(state);
    }

    writeThroughRunState(state: SessionRunState): void {
        this.runUnitManager.writeThroughRunState(state);
    }

    flushRunState(sessionId: string): void {
        this.runUnitManager.flushRunState(sessionId);
    }

    settleRunState(input: SessionRunStateSettleInput): void {
        this.runUnitManager.settleRunState(input);
    }

    forgetRunState(sessionId: string): void {
        this.runUnitManager.forgetRunState(sessionId);
    }

    hydrateRunStates(): Promise<Result<SessionRunHydration, AppError>> {
        return this.runUnitManager.hydrateRunStates();
    }

    writeSessionFinalRate(sessionId: string, payload: StreamFinalRateSnapshot | null): void {
        this.runUnitManager.writeFinalRate(sessionId, payload);
    }
}
