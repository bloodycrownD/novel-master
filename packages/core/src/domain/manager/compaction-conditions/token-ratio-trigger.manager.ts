/**
 * Token-ratio compaction condition (v3; uses persisted context window).
 *
 * @module domain/manager/compaction-conditions/token-ratio.trigger
 */

import type { AgentSession } from "@/domain/model/agent/agent-session.js";
import type { AppError } from "@/errors/app-error.js";
import { Result } from "@/errors/either.js";
import { CurrentPromptTokens } from "@/domain/manager/tokenizer/resolve-current-prompt-tokens.manager.js";
import type { TokenCounterRegistry } from "@/domain/repo/tokenizer/port/token-counter-registry.port.js";
import type { TokenizerOverride } from "@/domain/model/tokenizer/tokenizer-override.js";
import type { CompactionEvaluationContext, CompactionConditionTrigger } from "../../model/compaction-conditions/compaction-condition-trigger.js";

export interface TokenRatioTriggerOptions {
    readonly tokenRatio: number;
    readonly resolveContextWindow: (evaluation: CompactionEvaluationContext) => Promise<Result<number | null, AppError>>;
    /** Per-model tokenizer override (same source as Chat / CLI token counts). */
    readonly resolveTokenizerOverride: (evaluation: CompactionEvaluationContext) => Promise<Result<TokenizerOverride, AppError>>;
    /**
   * 当计数走 heuristic 时，effective 阈值再乘这个系数（< 1）。
   * heuristic 容易低估真实 token 数，所以把阈值压低、让压缩更早触发，
   * 避免因计数不准而冲破上下文窗口。默认 {@link DEFAULT_HEURISTIC_SAFETY_FACTOR}。
   */
    readonly heuristicSafetyFactor?: number;
}

/**
 * heuristic 计数的默认保守系数：阈值打到精确档的 85%，
 * 留出 15% 的缓冲吸收估算误差。仅当 counterKind === "heuristic" 时生效。
 */
const DEFAULT_HEURISTIC_SAFETY_FACTOR = 0.85;

/** Fires when full prompt tokens exceed `floor(contextWindow * tokenRatio)`. */
export class TokenRatioConditionTrigger implements CompactionConditionTrigger {
    constructor(private readonly options: TokenRatioTriggerOptions, private readonly tokenCounters: TokenCounterRegistry) {}

    async shouldTrigger(_session: AgentSession, evaluation: CompactionEvaluationContext): Promise<Result<boolean, AppError>> {
        const contextWindow = await this.options.resolveContextWindow(evaluation);
        if (!contextWindow.ok) return Result.err(contextWindow.error);
        if (contextWindow.value == null) {
            return Result.ok(false);
        }

        const tokenizerOverride = await this.options.resolveTokenizerOverride(evaluation);
        if (!tokenizerOverride.ok) return Result.err(tokenizerOverride.error);
        // 压缩评估路径必传 tools：本地估算含 tools 段后与 API 口径可比，否则本地值
        // 系统性偏小、阈值判定偏保守（详见 helper 头注释）。sessionKkv 交给读口做
        // 跨重启的 API 值恢复（runner 填入；缺省退化为纯进程内读，测试与旧调用方
        // 无需改动）。preferEstimate：无统计可用时读口直接 heuristic 折算——压缩
        // 判定**绝不**为本地计数阻塞 run（glm 原生整串大上下文单次 ~5.8s，切模型/
        // 回滚后首个 step 会踩）；heuristic 档自动乘保守系数，方向安全。
        const tokenRead = await CurrentPromptTokens.resolve(evaluation.sessionId, { layout: evaluation.layout, ctx: evaluation.ctx, savedModelId: evaluation.modelContext.savedModelId, registry: this.tokenCounters, tokenizerOverride: tokenizerOverride.value, ...(evaluation.tools != null ? { tools: evaluation.tools } : {}) }, { sessionKkv: evaluation.sessionKkv, preferEstimate: true });
        if (tokenRead.kind !== "completed") {
            // 中途弃权沿返回值到达（错误通道迁移二期；本触发器不透传 shouldBail，
            // 恒不到）：不触发压缩，绝不为阈值判定阻塞 run。
            return Result.ok(false);
        }
        const { tokenCount, counterKind, estimated } = tokenRead.value;

        // 非精确计数（heuristic 或任何 estimated 估算档——preferEstimate 的
        // heuristic+CJK 下限估算，或家族计数器的降级估读）不精确、可能低估，
        // 触发保守阈值：把比例阈值再乘一个 < 1 的安全系数，让压缩比精确计数
        // 更早发生。
        const safetyFactor = counterKind === "heuristic" || estimated ? this.options.heuristicSafetyFactor ?? DEFAULT_HEURISTIC_SAFETY_FACTOR : 1;
        const effective = Math.floor(contextWindow.value * this.options.tokenRatio * safetyFactor);
        return Result.ok(tokenCount > effective);
    }
}
