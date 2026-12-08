/**
 * Agent run result types.
 *
 * @module domain/model/agent/agent-run-result
 */

import type { LlmTokenUsage } from "@/internal/domain/model/llm/llm-protocol-types.js";

/** Summary of one model round-trip within a run. */
export interface ModelRoundSummary {
    readonly step: number;
    readonly hadToolUse: boolean;
    readonly finished: boolean;
    readonly usage?: LlmTokenUsage;
}

/** Outcome of {@link AgentRunner.run}. */
export interface AgentRunResult {
    readonly stepsExecuted: number;
    readonly finished: boolean;
    /** `DOOM_LOOP` terminates via thrown {@link AppError}, not this field. */
    readonly stopReason: "completed" | "max_steps" | "error" | "cancelled";
    readonly rounds: readonly ModelRoundSummary[];
}
