/**
 * Token-ratio compaction condition (v3; uses persisted context window).
 *
 * 读数来源经行间取（providerModels / promptTokenUsage；家族注册中心直用驱动出口
 * 的 TokenizerRegistry 登记表常量，行 tokenizerFamilyRegistry 退役，
 * 对象装配拍板②：原装配点注入的两个 resolve 回调改成类内取值属性）——压缩触发器
 * 不反向依赖 service（读口接线住本触发器，经登记表行间取）；安全系数只认读数的
 * `estimated` 标记，不做 counterKind 字符串比对。
 *
 * 归位记录（构造参数整改，负责人 2026-12-13 口径）：原住 manager/compaction-conditions
 * /token-ratio-trigger.manager.ts，与同目录 visible-floor.trigger 的 VisibleFloorTrigger
 * 同形态——无状态判定
 * 策略、构造参数只有两个配置值（tokenRatio / heuristicSafetyFactor）、每轮评估按当次
 * conditions 现造、经 CompactionConditionTrigger 接口被 CompositeConditionTrigger 组合
 * 消费——零件按调用数据现造不算违规，归零件层 component/compaction-conditions
 * （授权越界：仅本文件搬入与原文件删除）。类名、构造与成员逐字不变。
 *
 * @module component/compaction-conditions/token-ratio-trigger
 */

import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { ResolvedPromptTokens } from "@/internal/domain/model/tokenizer/resolved-prompt-tokens.js";
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import { TokenizerRegistry } from "@/api/driver/nmtp.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { CompactionEvaluationContext, CompactionConditionTrigger } from "../../model/compaction-conditions/compaction-condition-trigger.js";

export interface TokenRatioTriggerOptions {
    readonly tokenRatio: number;
    /**
   * 当计数走估算档（estimated:true）时，effective 阈值再乘这个系数（< 1）。
   * 估算读数容易低估真实 token 数，所以把阈值压低、让压缩更早触发，
   * 避免因计数不准而冲破上下文窗口。默认 {@link DEFAULT_HEURISTIC_SAFETY_FACTOR}。
   */
    readonly heuristicSafetyFactor?: number;
}

/**
 * 估算档的默认保守系数：阈值打到精确档的 85%，
 * 留出 15% 的缓冲吸收估算误差。仅当读数 `estimated === true` 时生效。
 */
const DEFAULT_HEURISTIC_SAFETY_FACTOR = 0.85;

/** 会话参数占位窄切片（原 domain/model/agent/agent-session.ts 端口删除后的本地结构化类型；`_session` 未使用，零成本避免 manager:compaction-conditions → manager:agent 新边）。 */
interface TokenRatioTriggerSession {
    list(): Promise<readonly ChatMessageData[]>;
}

/** provider 读口窄切片（行 providerModels 的成员投影；manager 不引 api/service 的端口类型，RunCompactionMessages 同款）。 */
interface ProviderModelCompactionReads {
    getContextWindow(savedModelId: string): Promise<Result<number | null, AppError>>;
    getTokenCounterMode(savedModelId: string): Promise<Result<TokenizerOverride, AppError>>;
}

/** Fires when full prompt tokens exceed `floor(contextWindow * tokenRatio)`. */
export class TokenRatioConditionTrigger implements CompactionConditionTrigger {
    /** 依赖构造参数改取值属性（对象装配拍板②）：provider 读口经 providerModels 行间取（窄切片投影）。 */
    private get providerModels(): ProviderModelCompactionReads { return CoreInternal.get("providerModels"); }

    constructor(private readonly options: TokenRatioTriggerOptions) {}

    async shouldTrigger(_session: TokenRatioTriggerSession, evaluation: CompactionEvaluationContext): Promise<Result<boolean, AppError>> {
        // 上下文窗口读口：原装配点注入回调的接线逐字同源（providerModels 行的 getContextWindow）。
        const contextWindow = await this.providerModels.getContextWindow(evaluation.modelContext.savedModelId);
        if (!contextWindow.ok) return Result.err(contextWindow.error);
        if (contextWindow.value == null) {
            return Result.ok(false);
        }

        // 用量读口：override 解析与 PromptTokenUsage.resolve 参数组装（原装配点注入回调的接线逐字同源）。
        // 压缩评估路径必传 tools：本地估算含 tools 段后与 API 口径可比；sessionKkv 交给读口做跨重启的 API 值恢复。
        // preferEstimate：无统计可用时读口直接估算折算——压缩判定**绝不**为本地计数阻塞 run；估算档自动乘保守系数，方向安全。
        const override = await this.providerModels.getTokenCounterMode(evaluation.modelContext.savedModelId);
        const tokenRead: Outcome<ResolvedPromptTokens> = override.ok ? await CoreInternal.get("promptTokenUsage").resolve(evaluation.sessionId, { layout: evaluation.layout, ctx: evaluation.ctx, savedModelId: evaluation.modelContext.savedModelId, registry: TokenizerRegistry, tokenizerOverride: override.value, ...(evaluation.tools != null ? { tools: evaluation.tools } : {}) }, { sessionKkv: evaluation.sessionKkv, preferEstimate: true }) : { kind: "failed", error: override.error };
        if (tokenRead.kind !== "completed") {
            // 中途弃权沿返回值到达（错误通道迁移二期；本触发器不透传 shouldBail，
            // 恒不到）：不触发压缩，绝不为阈值判定阻塞 run。
            return Result.ok(false);
        }
        const { tokenCount, estimated } = tokenRead.value;

        // 非精确计数（估算档——preferEstimate 的 heuristic+CJK 下限估算，或家族
        // 计数器的降级估读）不精确、可能低估，触发保守阈值：把比例阈值再乘一个
        // < 1 的安全系数，让压缩比精确计数更早发生。只认 estimated 标记（D5），
        // 不比对 counterKind 字符串。
        const safetyFactor = estimated ? this.options.heuristicSafetyFactor ?? DEFAULT_HEURISTIC_SAFETY_FACTOR : 1;
        const effective = Math.floor(contextWindow.value * this.options.tokenRatio * safetyFactor);
        return Result.ok(tokenCount > effective);
    }
}
