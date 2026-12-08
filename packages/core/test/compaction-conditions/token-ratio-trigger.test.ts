/**
 * T-T9：TokenRatioConditionTrigger——读数经注入（resolvePromptUsage），安全系数
 * 只认 estimated 标记：estimated:true 读数乘 0.85、estimated:false 不乘（无论
 * counterKind 是什么字符串值）；注入接线后与旧双判定的触发结果在全部现有用例
 * 上一致。
 */
import assert from "node:assert/strict";
import {  beforeEach, describe, it  } from "node:test";
import {  TokenRatioConditionTrigger  } from "../../src/internal/domain/manager/compaction-conditions/token-ratio-trigger.manager.js";
import type { TokenRatioTriggerOptions } from "../../src/internal/domain/manager/compaction-conditions/token-ratio-trigger.manager.js";
import {  sessionApiPromptTokenCache  } from "../../src/internal/domain/repo/tokenizer/session-api-prompt-token-cache.js";
import {  SessionApiPromptTokenEntry  } from "../../src/internal/domain/repo/tokenizer/session-api-prompt-token-store.js";
import {  PROMPT_TOKENS_LAST_USAGE_KEY, SESSION_KKV_DOMAIN_PROMPT_TOKENS  } from "@/api/model/session-kkv/session-kkv-domains.js";
import type { SessionKkvService } from "../../src/internal/domain/repo/session-kkv/port/session-kkv.port.js";
import {  createMemorySessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import {  InMemoryAgentSession  } from "../../src/internal/domain/component/agent/in-memory-agent-session.js";
import {  PromptTokenUsage  } from "../../src/api/service/tokenizer/impl/prompt-usage.service.js";
import {  chunkCountingFakeFactory, mountTokenizerRegistryForTests  } from "../helpers/mount-tokenizer-registry-for-tests.js";
import {  TokenizerFamilyRegistry  } from "../../src/internal/domain/manager/tokenizer/family-registry.manager.js";
import {  Result  } from "../../src/api/common/errors/either.js";
import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { PromptRenderContext } from "@/api/model/prompt/prompt-render-context.js";
import type { CompactionEvaluationContext } from "../../src/internal/domain/model/compaction-conditions/compaction-condition-trigger.js";

function systemOnlyEvaluation(
    systemContent: string,
    sessionId = "sess-token-ratio",
    sessionKkv: SessionKkvService = createMemorySessionKkv()
) {
    const layout: AgentPromptLayout = {
        system: systemContent,
        persist: [],
        dynamic: [],
    };
    const ctx: PromptRenderContext = {
        workplaceDisplay: "",
        messages: [],
    };
    return {
        sessionId,
        modelContext: {
            workspaceModelId: "openai/gpt-4o",
            savedModelId: "openai/gpt-4o",
        },
        promptInput: { system: systemContent, messages: [] },
        layout,
        ctx,
        sessionKkv,
    };
}

/** 直接落一条 API 占用到 KKV（模拟上一轮 completed run 的落库值）。 */
function seedKkvEntry(
    sessionKkv: SessionKkvService,
    sessionId: string,
    promptTokens: number
): Promise<void> {
    return sessionKkv.set(
        sessionId,
        SESSION_KKV_DOMAIN_PROMPT_TOKENS,
        PROMPT_TOKENS_LAST_USAGE_KEY,
        SessionApiPromptTokenEntry.serialize({
            promptTokens,
            atMs: Date.now(),
            savedModelId: "openai/gpt-4o",
        })
    );
}

/**
 * 与 bootstrap/compaction-conditions/compaction-factory 同款的读口接线：闭包
 * 组装 params（含 override 透传口）并调 PromptTokenUsage.resolve。override 参数
 * 为测试注入口（生产接线经 providerModels.getTokenCounterMode）。
 */
function wiredResolvePromptUsage(overrides?: { tokenizerOverride?: "auto" | "heuristic" | "tiktoken" }): NonNullable<TokenRatioTriggerOptions["resolvePromptUsage"]> {
    return async (evaluation: CompactionEvaluationContext) => PromptTokenUsage.resolve(evaluation.sessionId, {
        layout: evaluation.layout,
        ctx: evaluation.ctx,
        savedModelId: evaluation.modelContext.savedModelId,
        registry: TokenizerFamilyRegistry,
        ...(overrides?.tokenizerOverride != null ? { tokenizerOverride: overrides.tokenizerOverride } : {}),
    }, { sessionKkv: evaluation.sessionKkv, preferEstimate: true });
}

function makeTrigger(options?: Partial<TokenRatioTriggerOptions>): TokenRatioConditionTrigger {
    return new TokenRatioConditionTrigger({
        tokenRatio: 0.8,
        resolveContextWindow: async () => Result.ok(100_000),
        resolvePromptUsage: wiredResolvePromptUsage(),
        ...options,
    });
}

describe("TokenRatioConditionTrigger", () => {
    beforeEach(() => {
        mountTokenizerRegistryForTests({ families: { tiktoken: chunkCountingFakeFactory("tiktoken").factory } });
        sessionApiPromptTokenCache.clearAll();
    });

    it("does not fire below threshold or when context window is unknown", async () => {
        const session = new InMemoryAgentSession();
        const evaluation = systemOnlyEvaluation("sys");

        const below = makeTrigger({ tokenRatio: 0.8 });
        assert.equal((await below.shouldTrigger(session, evaluation)).value, false);

        assert.equal(
            (await makeTrigger({ tokenRatio: 0.8, resolveContextWindow: async () => Result.ok(null) }).shouldTrigger(session, evaluation)).value,
            false,
        );
    });

    it("fires when token count exceeds floor(contextWindow × ratio)", async () => {
        const session = new InMemoryAgentSession();
        const evaluation = systemOnlyEvaluation("(small)", "sess-above-threshold");

        // Prime the API cache so resolve skips the real counter.
        // threshold = floor(100_000 × 0.8) = 80_000; 85_001 > 80_000 → fires.
        sessionApiPromptTokenCache.set("sess-above-threshold", {
            promptTokens: 85_001,
            updatedAt: Date.now(),
        });

        assert.equal((await makeTrigger().shouldTrigger(session, evaluation)).value, true);
    });

    it("does not fire when token count equals threshold (strict >)", async () => {
        const session = new InMemoryAgentSession();
        const evaluation = systemOnlyEvaluation("(small)", "sess-at-threshold");

        // threshold = floor(100_000 × 0.8) = 80_000; 80_000 > 80_000 → false (strict >).
        sessionApiPromptTokenCache.set("sess-at-threshold", {
            promptTokens: 80_000,
            updatedAt: Date.now(),
        });

        assert.equal((await makeTrigger().shouldTrigger(session, evaluation)).value, false);
    });

    it("无统计可用时评估走估算档、不调计数器（preferEstimate，T5 改版）", async () => {
        const tiktokenFake = chunkCountingFakeFactory("tiktoken");
        mountTokenizerRegistryForTests({ families: { tiktoken: tiktokenFake.factory } });

        const session = new InMemoryAgentSession();
        const evaluation = systemOnlyEvaluation("hello world");

        const trigger = new TokenRatioConditionTrigger({
            tokenRatio: 0.8,
            resolveContextWindow: async () => Result.ok(100_000),
            resolvePromptUsage: wiredResolvePromptUsage({ tokenizerOverride: "heuristic" }),
        });

        const outcome = await trigger.shouldTrigger(session, evaluation);
        assert.equal(outcome.value, false, "「hello world」远低于阈值");
        // 评估路径估算优先：读口估算即回，家族计数器一次都不被调
        // ——压缩判定不得为本地计数阻塞 run（glm 原生整串 ~5.8s）。
        assert.equal(tiktokenFake.calls.length, 0, "评估的本地分支不得调计数器");
    });

    it("heuristic 估算走保守阈值，比 api 精确档更早触发压缩（T-T9：estimated:true 乘 0.85）", async () => {
        const session = new InMemoryAgentSession();
        const sessionKkv = createMemorySessionKkv();
        // 注入通道 = 正文本身（2026-09-30 起估算读数改「单趟 CJK 感知字符折算」）。
        // 45_122 个汉字 × 1.64 ≈ 74_000 token，稳落「保守阈值 68_000 之上、精确
        // 阈值 80_000 之下」的区间（区间宽 12_000，取值不贴边）。
        const bandText = "中".repeat(45_122);
        const evaluation = systemOnlyEvaluation(
            bandText,
            "sess-heuristic-factor",
            sessionKkv
        );

        // contextWindow=100000、tokenRatio=0.8：精确阈值=80000，估算档默认阈值=68000。
        assert.equal(
            (await makeTrigger().shouldTrigger(session, evaluation)).value,
            true,
            "估算档（estimated:true）必须走保守阈值"
        );
        // safetyFactor=1 时退化回精确阈值，不再提前触发。
        assert.equal((await makeTrigger({ heuristicSafetyFactor: 1 }).shouldTrigger(session, evaluation)).value, false);

        // 对照：同数值走 api 精确档（estimated:false）不乘系数 → 不触发。
        await seedKkvEntry(sessionKkv, "sess-heuristic-factor", 75_000);
        assert.equal(
            (await makeTrigger().shouldTrigger(session, evaluation)).value,
            false,
            "api 基线命中时不乘保守系数",
        );
    });

    it("T-T9: counterKind 字符串不参与判定——estimated:false 不乘系数（api 档）", async () => {
        const sessionKkv = createMemorySessionKkv();
        const session = new InMemoryAgentSession();
        const evaluation = systemOnlyEvaluation(
            "(tiny)",
            "sess-api-no-factor",
            sessionKkv
        );

        // 75_000 落在「估算保守阈值 68_000 之上、精确阈值 80_000 之下」：
        // api 口径（estimated:false，counterKind="api"）→ 不触发；若仍比对
        // counterKind 字符串或误当估算 → 会触发。
        await seedKkvEntry(sessionKkv, "sess-api-no-factor", 75_000);
        sessionApiPromptTokenCache.clearAll();

        assert.equal((await makeTrigger().shouldTrigger(session, evaluation)).value, false);
    });

    it("KKV 命中（跨重启）：进程内热层空时仍按 API 值判定", async () => {
        const sessionKkv = createMemorySessionKkv();
        const session = new InMemoryAgentSession();
        const evaluation = systemOnlyEvaluation(
            "(tiny)",
            "sess-kkv-hit",
            sessionKkv
        );

        // 上一轮 completed run 落库的 API 值：threshold = floor(100_000×0.8)=80_000，
        // 85_001 > 80_000 → 触发。若 KKV 未被读到，本地字符估算只有个位数 → 不触发。
        await seedKkvEntry(sessionKkv, "sess-kkv-hit", 85_001);
        sessionApiPromptTokenCache.clearAll(); // 模拟重启：只留 KKV

        assert.equal((await makeTrigger().shouldTrigger(session, evaluation)).value, true);
    });

    it("指纹不符（KKV 值属于别的模型）→ 当 miss 走本地估算", async () => {
        const sessionKkv = createMemorySessionKkv();
        const session = new InMemoryAgentSession();
        const evaluation = systemOnlyEvaluation(
            "(tiny)",
            "sess-fingerprint-miss",
            sessionKkv
        );

        await sessionKkv.set(
            "sess-fingerprint-miss",
            SESSION_KKV_DOMAIN_PROMPT_TOKENS,
            PROMPT_TOKENS_LAST_USAGE_KEY,
            SessionApiPromptTokenEntry.serialize({
                promptTokens: 99_999,
                atMs: Date.now(),
                savedModelId: "anthropic/claude-other",
            })
        );
        sessionApiPromptTokenCache.clearAll();

        // 不采用 99_999（否则必触发）；本地估算 + 估算安全系数下也不会触发。
        assert.equal((await makeTrigger().shouldTrigger(session, evaluation)).value, false);
    });

    it("T-T9: 注入的读口返回非 completed（弃权/失败）→ 不触发、不抛错", async () => {
        const session = new InMemoryAgentSession();
        const evaluation = systemOnlyEvaluation("(small)", "sess-not-completed");
        const trigger = new TokenRatioConditionTrigger({
            tokenRatio: 0.8,
            resolveContextWindow: async () => Result.ok(100_000),
            resolvePromptUsage: async () => ({ kind: "cancelled", reason: "user-stop" }),
        });
        assert.equal((await trigger.shouldTrigger(session, evaluation)).value, false, "压缩判定绝不为读数阻塞 run");
    });
});
