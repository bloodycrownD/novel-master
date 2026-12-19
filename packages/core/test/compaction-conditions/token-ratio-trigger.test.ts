/**
 * T-T9：TokenRatioConditionTrigger——读数经注入（resolvePromptUsage），安全系数
 * 只认 estimated 标记：estimated:true 读数乘 0.85、estimated:false 不乘（无论
 * counterKind 是什么字符串值）；注入接线后与旧双判定的触发结果在全部现有用例
 * 上一致。
 */
import assert from "node:assert/strict";
import {  beforeEach, describe, it  } from "node:test";
import {  TokenRatioConditionTrigger  } from "../../src/api/service/compaction-conditions/impl/token-ratio-trigger.js";
const sessionApiPromptTokenCache = getInternalRow("sessionApiPromptTokenCache");
import {  SessionApiPromptTokenEntry  } from "../../src/internal/domain/repository/tokenizer/impl/session-api-prompt-token-store.repository.js";
import {  PROMPT_TOKENS_LAST_USAGE_KEY, SESSION_KKV_DOMAIN_PROMPT_TOKENS  } from "@/api/model/session-kkv/session-kkv-domains.js";
import type { SessionKkvService } from "../../src/api/model/session-kkv/session-kkv.js";
import {  createMemorySessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import {  InMemoryAgentSession  } from "../../src/internal/domain/component/agent/agent-in-memory-session.js";
import {  PromptUsageManager  } from "../../src/internal/domain/manager/tokenizer/prompt-usage.manager.js";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import type { ModelService } from "../../src/api/service/model/port/model.port.js";
import {  chunkCountingFakeFactory  } from "../helpers/mount-tokenizer-registry-for-tests.js";
// 登记行 tokenizerFamilyRegistry 已退役（driver-system 整改）：mount 目标改 TokenizerRegistry 登记表常量，生产消费方（prompt-usage.manager）引的就是它。
import {  TokenizerRegistry  } from "../../src/api/driver/nmtp.js";
import {  Result  } from "../../src/api/common/errors/result.js";
import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { PromptRenderContext } from "@/api/model/prompt/prompt-render-context.js";

function systemOnlyEvaluation(
    systemContent: string,
    sessionId = "sess-token-ratio"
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
    };
}

async function triggerOutcome(
    trigger: TokenRatioConditionTrigger,
    session: InMemoryAgentSession,
    evaluation: ReturnType<typeof systemOnlyEvaluation>
): Promise<boolean> {
    const result = await trigger.shouldTrigger(session, evaluation);
    assert.ok(result.ok, "shouldTrigger 应返回 ok");
    return result.value;
}

/** 直接落一条 API 占用到 KKV（模拟上一轮 completed run 的落库值）。 */
async function seedKkvEntry(
    sessionKkv: SessionKkvService,
    sessionId: string,
    promptTokens: number
): Promise<void> {
    await sessionKkv.set(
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
 * di 测试改道（对象装配方案「测试」节）：触发器的两个注入回调收编成类内取值属性
 * （models / promptTokenUsage 行间取）退役——上下文窗口与 counter mode 经
 * 假 ModelService 行注入（管理器只消费 getContextWindow / getTokenCounterMode
 * 两个读口），用量读口走真 promptTokenUsage 常驻行（读数源都是进程内假件：
 * memory KKV / 热层缓存 / 挂载的家族注册中心，不触 conn）。
 * repo-as-parameter 归位后 sessionKkv 不再经评估入参递进——用量读口经内部行
 * sessionKkv 自取，本助手把调用方给的（或缺省新建的）memory KKV 登记成该行。
 */
/** 构造一条带指定上下文窗口与计数模式的测试模型（触发器经 modelService.queryById 读取设置）。 */
function makeModel(contextWindow: number, tokenCounterMode: "auto" | "heuristic" | "tiktoken") {
    return {
        id: "openai/gpt-4o",
        providerId: "provider-test",
        vendorModelId: "gpt-4o",
        modelName: "gpt-4o",
        settings: {
            schemaVersion: 2,
            internal: { contextWindowTokens: contextWindow, tokenCounterMode },
            generation: { sampling: { enabled: false }, thinkingLevel: "off" },
        },
        enabled: true,
        createdAtMs: 0,
        updatedAtMs: 0,
    };
}

function makeTrigger(options?: { tokenRatio?: number; heuristicSafetyFactor?: number; contextWindow?: number | null; tokenCounterMode?: "auto" | "heuristic" | "tiktoken"; sessionKkv?: SessionKkvService }): TokenRatioConditionTrigger {
    freshCore({} as TdbcConnection);
    registerInternalRow("modelService", {
        queryById: async () => Result.ok(options?.contextWindow === null ? null : makeModel(options?.contextWindow ?? 100_000, options?.tokenCounterMode ?? "auto")),
    } as unknown as ModelService);
    registerInternalRow("sessionKkv", options?.sessionKkv ?? createMemorySessionKkv());
    return new TokenRatioConditionTrigger({
        tokenRatio: options?.tokenRatio ?? 0.8,
        ...(options?.heuristicSafetyFactor != null ? { heuristicSafetyFactor: options.heuristicSafetyFactor } : {}),
    });
}

describe("TokenRatioConditionTrigger", () => {
    beforeEach(() => {
        // driverName 缺省 "node" 与旧 helper 同值——scope 断源护栏依赖同值。
        TokenizerRegistry.clearForTests();
        TokenizerRegistry.mount({ driverName: "node", factories: { tiktoken: chunkCountingFakeFactory("tiktoken").factory } });
        sessionApiPromptTokenCache.clearAll();
    });

    it("does not fire below threshold or when context window is unknown", async () => {
        const session = new InMemoryAgentSession();
        const evaluation = systemOnlyEvaluation("sys");

        const below = makeTrigger({ tokenRatio: 0.8 });
        assert.equal(await triggerOutcome(below, session, evaluation), false);

        assert.equal(
            await triggerOutcome(makeTrigger({ contextWindow: null }), session, evaluation),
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

        assert.equal(await triggerOutcome(makeTrigger(), session, evaluation), true);
    });

    it("does not fire when token count equals threshold (strict >)", async () => {
        const session = new InMemoryAgentSession();
        const evaluation = systemOnlyEvaluation("(small)", "sess-at-threshold");

        // threshold = floor(100_000 × 0.8) = 80_000; 80_000 > 80_000 → false (strict >).
        sessionApiPromptTokenCache.set("sess-at-threshold", {
            promptTokens: 80_000,
            updatedAt: Date.now(),
        });

        assert.equal(await triggerOutcome(makeTrigger(), session, evaluation), false);
    });

    it("无统计可用时评估走估算档、不调计数器（preferEstimate，T5 改版）", async () => {
        const tiktokenFake = chunkCountingFakeFactory("tiktoken");
        TokenizerRegistry.clearForTests();
        TokenizerRegistry.mount({ driverName: "node", factories: { tiktoken: tiktokenFake.factory } });

        const session = new InMemoryAgentSession();
        const evaluation = systemOnlyEvaluation("hello world");

        const trigger = makeTrigger({ tokenCounterMode: "heuristic" });

        assert.equal(await triggerOutcome(trigger, session, evaluation), false, "「hello world」远低于阈值");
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
            "sess-heuristic-factor"
        );

        // contextWindow=100000、tokenRatio=0.8：精确阈值=80000，估算档默认阈值=68000。
        assert.equal(
            await triggerOutcome(makeTrigger({ sessionKkv }), session, evaluation),
            true,
            "估算档（estimated:true）必须走保守阈值"
        );
        // safetyFactor=1 时退化回精确阈值，不再提前触发。
        assert.equal(await triggerOutcome(makeTrigger({ heuristicSafetyFactor: 1, sessionKkv }), session, evaluation), false);

        // 对照：同数值走 api 精确档（estimated:false）不乘系数 → 不触发。
        await seedKkvEntry(sessionKkv, "sess-heuristic-factor", 75_000);
        assert.equal(
            await triggerOutcome(makeTrigger({ sessionKkv }), session, evaluation),
            false,
            "api 基线命中时不乘保守系数"
        );
    });

    it("T-T9: counterKind 字符串不参与判定——estimated:false 不乘系数（api 档）", async () => {
        const sessionKkv = createMemorySessionKkv();
        const session = new InMemoryAgentSession();
        const evaluation = systemOnlyEvaluation(
            "(tiny)",
            "sess-api-no-factor"
        );

        // 75_000 落在「估算保守阈值 68_000 之上、精确阈值 80_000 之下」：
        // api 口径（estimated:false，counterKind="api"）→ 不触发；若仍比对
        // counterKind 字符串或误当估算 → 会触发。
        await seedKkvEntry(sessionKkv, "sess-api-no-factor", 75_000);
        sessionApiPromptTokenCache.clearAll();

        assert.equal(await triggerOutcome(makeTrigger({ sessionKkv }), session, evaluation), false);
    });

    it("KKV 命中（跨重启）：进程内热层空时仍按 API 值判定", async () => {
        const sessionKkv = createMemorySessionKkv();
        const session = new InMemoryAgentSession();
        const evaluation = systemOnlyEvaluation(
            "(tiny)",
            "sess-kkv-hit"
        );

        // 上一轮 completed run 落库的 API 值：threshold = floor(100_000×0.8)=80_000，
        // 85_001 > 80_000 → 触发。若 KKV 未被读到，本地字符估算只有个位数 → 不触发。
        await seedKkvEntry(sessionKkv, "sess-kkv-hit", 85_001);
        sessionApiPromptTokenCache.clearAll(); // 模拟重启：只留 KKV

        assert.equal(await triggerOutcome(makeTrigger({ sessionKkv }), session, evaluation), true);
    });

    it("指纹不符（KKV 值属于别的模型）→ 当 miss 走本地估算", async () => {
        const sessionKkv = createMemorySessionKkv();
        const session = new InMemoryAgentSession();
        const evaluation = systemOnlyEvaluation(
            "(tiny)",
            "sess-fingerprint-miss"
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
        assert.equal(await triggerOutcome(makeTrigger({ sessionKkv }), session, evaluation), false);
    });

    it("T-T9: 注入的读口返回非 completed（弃权/失败）→ 不触发、不抛错", async () => {
        const session = new InMemoryAgentSession();
        const evaluation = systemOnlyEvaluation("(small)", "sess-not-completed");
        // di 测试改道：用法读口假件经 promptUsageManager 行登记（原构造参数注入口
        // 随触发器收编退役）；弃权 outcome 沿返回值到达——触发器不透传 shouldBail，
        // 弃权形态只能经行假件注入，非 completed 分支（不触发、不抛错）由本用例锁住。
        freshCore({} as TdbcConnection);
        registerInternalRow("modelService", {
            queryById: async () => Result.ok(makeModel(100_000, "auto")),
        } as unknown as ModelService);
        registerInternalRow("promptUsageManager", {
            resolve: async () => ({ kind: "cancelled", reason: "user-stop" }),
        } as unknown as PromptUsageManager);
        registerInternalRow("sessionKkv", createMemorySessionKkv());
        const trigger = new TokenRatioConditionTrigger({ tokenRatio: 0.8 });
        assert.equal(await triggerOutcome(trigger, session, evaluation), false, "压缩判定绝不为读数阻塞 run");
    });
});
