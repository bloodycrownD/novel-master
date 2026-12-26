/**
 * TokenRatioConditionTrigger（T-CT1/T-CT2）：读数走 sessionUsageManager.contextUsage
 * （与界面同一份计算）；安全系数只认来源档位——heuristic 档阈值乘 0.85、
 * provider 档不打折；无 contextWindow 不触发；请求视图取评估上下文的
 * promptInput + tools。
 *
 * contextUsage 假件直接登记进 sessionUsageManager 行——占用算法本身（两档
 * 来源判定）由 test/usage/session-usage.test.ts 覆盖，本文件只锁触发器的
 * 阈值折扣与视图组装。
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TokenRatioConditionTrigger } from "../../src/api/service/compaction-conditions/impl/token-ratio-trigger.js";
import type { SessionUsageManager } from "../../src/internal/domain/manager/usage/session-usage.manager.js";
import type { CompactionEvaluationContext } from "../../src/internal/domain/model/compaction-conditions/compaction-condition-trigger.js";
import type { CompactionTriggerSession } from "../../src/api/service/compaction-conditions/impl/composite-trigger.js";
import type { TokenEstimateRequestView } from "../../src/api/common/token-estimate/token-feature-buckets.js";
import type { LlmToolDefinition } from "../../src/api/model/llm/index.js";
import { AppError } from "../../src/api/common/errors/app-error.js";
import { Result } from "../../src/api/common/errors/result.js";
import { freshCore, registerInternalRow } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

freshCore({} as TdbcConnection);

const MODEL_ID = "openai/gpt-4o";

/** 读口假件的返回形状（tokenCount / contextWindow / source 由用例指定）。 */
interface UsageFake {
    readonly tokenCount: number;
    readonly contextWindow: number | null;
    readonly source: "provider" | "heuristic";
    readonly error?: boolean;
}

let lastView: TokenEstimateRequestView | undefined;

function mountUsage(usage: UsageFake): void {
    lastView = undefined;
    registerInternalRow("sessionUsageManager", {
        contextUsage: async (_sessionId: string, savedModelId: string, view?: TokenEstimateRequestView) => {
            assert.equal(savedModelId, MODEL_ID);
            lastView = view;
            if (usage.error === true) {
                return Result.err(new AppError("CHAT_NOT_FOUND", { kind: "session", id: "sess-token-ratio" }));
            }
            return Result.ok({ tokenCount: usage.tokenCount, contextWindow: usage.contextWindow, source: usage.source });
        },
    } as unknown as SessionUsageManager);
}

function makeEvaluation(tools?: readonly LlmToolDefinition[]): CompactionEvaluationContext {
    return {
        sessionId: "sess-token-ratio",
        modelContext: { workspaceModelId: "openai/gpt-4o", savedModelId: MODEL_ID },
        promptInput: { system: "sys", messages: [] },
        layout: { system: "sys", persist: [], dynamic: [] },
        ctx: { workplaceDisplay: "", messages: [] },
        ...(tools != null ? { tools } : {}),
    };
}

async function triggerOutcome(usage: UsageFake, options?: { tokenRatio?: number; heuristicSafetyFactor?: number; tools?: readonly LlmToolDefinition[] }): Promise<Result<boolean, AppError>> {
    mountUsage(usage);
    const trigger = new TokenRatioConditionTrigger({ tokenRatio: options?.tokenRatio ?? 0.8, ...(options?.heuristicSafetyFactor != null ? { heuristicSafetyFactor: options.heuristicSafetyFactor } : {}) });
    return trigger.shouldTrigger({} as CompactionTriggerSession, makeEvaluation(options?.tools));
}

describe("TokenRatioConditionTrigger", () => {
    it("provider 档不打折：floor(cw × ratio) 阈值，超即触发（T-CT1）", async () => {
        // 阈值 = floor(100_000 × 0.8) = 80_000。
        const below = await triggerOutcome({ tokenCount: 80_000, contextWindow: 100_000, source: "provider" });
        assert.ok(below.ok && below.value === false, "恰好阈值不触发（严格 >）");
        const above = await triggerOutcome({ tokenCount: 80_001, contextWindow: 100_000, source: "provider" });
        assert.ok(above.ok && above.value === true, "服务商真值超阈值即触发");
    });

    it("heuristic 档阈值乘 0.85，比 provider 档更早触发（T-CT1）", async () => {
        // 75_000：provider 阈值 80_000 不触发；heuristic 阈值 floor(80_000 × 0.85) = 68_000 触发。
        const provider = await triggerOutcome({ tokenCount: 75_000, contextWindow: 100_000, source: "provider" });
        assert.ok(provider.ok && provider.value === false, "同读数 provider 档不打折");
        const heuristic = await triggerOutcome({ tokenCount: 75_000, contextWindow: 100_000, source: "heuristic" });
        assert.ok(heuristic.ok && heuristic.value === true, "heuristic 档走保守阈值");
        // 67_000 落在保守阈值之下：不触发。
        const under = await triggerOutcome({ tokenCount: 67_000, contextWindow: 100_000, source: "heuristic" });
        assert.ok(under.ok && under.value === false);
    });

    it("heuristicSafetyFactor 覆盖默认 0.85", async () => {
        // factor=1 时 heuristic 退化回精确阈值 80_000：75_000 不再提前触发。
        const outcome = await triggerOutcome({ tokenCount: 75_000, contextWindow: 100_000, source: "heuristic" }, { heuristicSafetyFactor: 1 });
        assert.ok(outcome.ok && outcome.value === false);
    });

    it("无 contextWindow 不触发（T-CT2）", async () => {
        const outcome = await triggerOutcome({ tokenCount: 999_999, contextWindow: null, source: "provider" });
        assert.ok(outcome.ok && outcome.value === false);
    });

    it("读口失败沿 Result.err 上行，不吞成不触发", async () => {
        const outcome = await triggerOutcome({ tokenCount: 0, contextWindow: 100_000, source: "provider", error: true });
        assert.equal(outcome.ok, false);
    });

    it("请求视图取评估上下文的 promptInput + tools", async () => {
        const tools: readonly LlmToolDefinition[] = [{ name: "grep", description: "搜正文", inputSchema: { type: "object" } }];
        await triggerOutcome({ tokenCount: 1, contextWindow: 100_000, source: "provider" }, { tools });
        assert.ok(lastView != null);
        assert.equal(lastView.system, "sys");
        assert.deepEqual(lastView.tools, tools);
    });
});
