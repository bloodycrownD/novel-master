/**
 * Agent run result types.
 *
 * @module domain/model/agent/agent-run-result
 */

import type { MessageUsage } from "@/api/model/message/message-usage.js";

/** Summary of one model round-trip within a run. */
export interface ModelRoundSummary {
    readonly step: number;
    readonly hadToolUse: boolean;
    readonly finished: boolean;
    readonly usage?: MessageUsage;
}

/** Outcome of {@link AgentRunner.run}. */
export interface AgentRunResult {
    readonly stepsExecuted: number;
    readonly finished: boolean;
    /** `DOOM_LOOP` terminates via thrown {@link AppError}, not this field. */
    readonly stopReason: "completed" | "max_steps" | "error" | "cancelled";
    readonly rounds: readonly ModelRoundSummary[];
}

/** 前奏期被按停时合成的运行结果：一步没跑、没有轮次（与运行器循环入口的取消路径同形状）。 */
export class PreludeCancelledRunResult implements AgentRunResult {
    readonly stepsExecuted = 0;
    readonly finished = false;
    readonly stopReason = "cancelled";
    readonly rounds = [];
}
