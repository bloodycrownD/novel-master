import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CompactionConditionEvaluator } from "../../src/internal/domain/manager/compaction-conditions/compaction-condition-evaluator.manager.js";
import { freshCore, registerInternalRow } from "../helpers/fresh-core.js";
import { Result } from "../../src/api/common/errors/result.js";
import { AppError } from "../../src/api/common/errors/app-error.js";
import { Model } from "../../src/api/model/provider/model.js";
import { ModelSettings } from "../../src/api/model/provider/model-settings.js";
import { DEFAULT_HIDE_START_DEPTH } from "../../src/api/model/compaction-conditions/compaction-conditions.js";
import type { CompactionConditions } from "../../src/api/model/compaction-conditions/compaction-conditions.js";
import type { CompactionEvaluationContext } from "../../src/internal/domain/model/compaction-conditions/compaction-condition-trigger.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

freshCore({} as TdbcConnection);

/** 占用读口假件的返回形状（tokenCount / contextWindow / source 由用例指定）。 */
interface UsageFake {
    readonly tokenCount: number;
    readonly contextWindow: number | null;
    readonly source: "measured" | "estimated";
    readonly error?: boolean;
}

const MODEL = new Model("m", "p", "openai/gpt-4o", "gpt-4o", new ModelSettings(100_000, { enabled: false }, "off"), true, 0, 0);
/** 两条条件都配上：阈值 floor(100_000 × 0.8) = 80_000，可见条数上限 12。 */
const BOTH: CompactionConditions = { enabled: true, tokenRatio: 0.8, visibleFloor: 12 };
const TOKEN_ONLY: CompactionConditions = { enabled: true, tokenRatio: 0.8 };
const FLOOR_ONLY: CompactionConditions = { enabled: true, visibleFloor: 12 };

let lastUsageArgs: readonly unknown[] = [];

function wire(usage: UsageFake, conditions: CompactionConditions | null): void {
    registerInternalRow("compactionConditionsStore", { getConditions: async () => Result.ok(conditions) } as never);
    registerInternalRow("sessionUsageManager", {
        contextUsage: async (...args: unknown[]) => {
            lastUsageArgs = args;
            if (usage.error === true) {
                return Result.err(new AppError("CHAT_NOT_FOUND", { kind: "session", id: "sess-compaction" }));
            }
            return Result.ok({ tokenCount: usage.tokenCount, contextWindow: usage.contextWindow, source: usage.source });
        },
    } as never);
}

function evaluation(visibleMessageCount = 3, tools?: readonly unknown[]): CompactionEvaluationContext {
    return {
        sessionId: "sess-compaction",
        model: MODEL,
        request: { system: "sys", messages: [], ...(tools != null ? { tools } : {}) },
        layout: { system: "sys", persist: [], dynamic: [] },
        ctx: { workplaceDisplay: "", messages: [] },
        visibleMessageCount,
    } as unknown as CompactionEvaluationContext;
}

async function shouldTrigger(usage: UsageFake, conditions: CompactionConditions | null, visibleMessageCount = 3): Promise<boolean> {
    wire(usage, conditions);
    const outcome = await new CompactionConditionEvaluator().shouldRequestCompaction(evaluation(visibleMessageCount));
    assert.equal(outcome.ok, true, "评估本身不该失败");
    return outcome.value;
}

describe("CompactionConditionEvaluator.shouldRequestCompaction", () => {
    it("未配置或未启用：不触发", async () => {
        assert.equal(await shouldTrigger({ tokenCount: 999_999, contextWindow: 100_000, source: "measured" }, null), false);
        assert.equal(await shouldTrigger({ tokenCount: 999_999, contextWindow: 100_000, source: "measured" }, { ...BOTH, enabled: false }), false);
    });

    it("实测档不打折：floor(窗口 × 比例) 为阈值，严格大于才触发", async () => {
        assert.equal(await shouldTrigger({ tokenCount: 80_000, contextWindow: 100_000, source: "measured" }, TOKEN_ONLY), false, "恰好等于阈值不触发");
        assert.equal(await shouldTrigger({ tokenCount: 80_001, contextWindow: 100_000, source: "measured" }, TOKEN_ONLY), true);
    });

    it("估算档阈值打 85 折，比实测档更早触发", async () => {
        // 保守阈值 floor(80_000 × 0.85) = 68_000。
        assert.equal(await shouldTrigger({ tokenCount: 75_000, contextWindow: 100_000, source: "measured" }, TOKEN_ONLY), false, "同一读数实测档不触发");
        assert.equal(await shouldTrigger({ tokenCount: 75_000, contextWindow: 100_000, source: "estimated" }, TOKEN_ONLY), true, "估算档提前触发");
        assert.equal(await shouldTrigger({ tokenCount: 67_000, contextWindow: 100_000, source: "estimated" }, TOKEN_ONLY), false, "落在保守阈值之下不触发");
    });

    it("模型没设上下文窗口时不知道占比，不触发", async () => {
        assert.equal(await shouldTrigger({ tokenCount: 999_999, contextWindow: null, source: "measured" }, TOKEN_ONLY), false);
    });

    it("token 没超但可见条数超了：触发（两条任一命中）", async () => {
        assert.equal(await shouldTrigger({ tokenCount: 1, contextWindow: 100_000, source: "measured" }, BOTH, 13), true);
        assert.equal(await shouldTrigger({ tokenCount: 1, contextWindow: 100_000, source: "measured" }, BOTH, 12), false, "可见条数恰好等于上限不触发");
    });

    it("只配可见条数时不读占用", async () => {
        lastUsageArgs = [];
        wire({ tokenCount: 999_999, contextWindow: 100_000, source: "measured" }, FLOOR_ONLY);
        assert.equal((await new CompactionConditionEvaluator().shouldRequestCompaction(evaluation(20))).value, true);
        assert.deepEqual(lastUsageArgs, []);
    });

    it("占用读口失败沿 Result.err 上行，不吞成「不触发」", async () => {
        wire({ tokenCount: 0, contextWindow: 100_000, source: "measured", error: true }, TOKEN_ONLY);
        const outcome = await new CompactionConditionEvaluator().shouldRequestCompaction(evaluation());
        assert.equal(outcome.ok, false);
    });

    it("占用读口收到的是会话 id、本 step 的请求内容和模型", async () => {
        const tools = [{ name: "grep", description: "搜正文", inputSchema: { type: "object" } }];
        wire({ tokenCount: 1, contextWindow: 100_000, source: "measured" }, TOKEN_ONLY);
        await new CompactionConditionEvaluator().shouldRequestCompaction(evaluation(3, tools));
        const [sessionId, request, model] = lastUsageArgs as [string, { system: string; tools: unknown }, Model];
        assert.equal(sessionId, "sess-compaction");
        assert.equal(request.system, "sys");
        assert.deepEqual(request.tools, tools);
        assert.equal(model, MODEL);
    });
});

describe("CompactionConditionEvaluator.getHideStartDepth", () => {
    async function depth(conditions: CompactionConditions | null): Promise<number> {
        wire({ tokenCount: 0, contextWindow: 100_000, source: "measured" }, conditions);
        const outcome = await new CompactionConditionEvaluator().getHideStartDepth();
        assert.equal(outcome.ok, true);
        return outcome.value;
    }

    it("未配置或没填时回落默认深度", async () => {
        assert.equal(await depth(null), DEFAULT_HIDE_START_DEPTH);
        assert.equal(await depth({ enabled: true }), DEFAULT_HIDE_START_DEPTH);
    });

    it("按配置值给", async () => {
        assert.equal(await depth({ enabled: false, hideStartDepth: 3 }), 3);
    });
});
