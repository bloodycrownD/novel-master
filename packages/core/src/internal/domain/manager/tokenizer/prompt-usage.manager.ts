/**
 * 会话 token 读口（chip / 指标条读数的编排壳）：转调 {@link SessionUsageManager}。
 *
 * 读数出自一份计算：build（会话提示词输入组装）→ 模型解析链
 * （`definition.model ?? session.agentConfig.modelId`）→
 * `SessionUsageManager.contextUsage`（provider 档基线真值 + 增量估算 /
 * heuristic 档整体估算）→ 权重随读数带出（两端流式指标条增量估算用）。
 * 读数单相，一次返回；弃权沿 null（run 在途，调用方保留旧读数）。
 *
 * @module domain/manager/tokenizer/prompt-usage.manager
 */

import { TokenFeatureBuckets } from "@/api/common/token-estimate/token-feature-buckets.js";
import type { SessionTokenStats } from "@/api/model/tokenizer/session-token-stats.js";
import { TokenEstimatorSolver } from "@/internal/infra/token-estimator/logic/token-estimator-solver.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";

/** {@link PromptUsageManager.estimateSession} 的入参。 */
export interface EstimateSessionParams {
    /** 项目 id（会话提示词输入组装的 scope 段）。 */
    readonly projectId: string;
    /** 会话 id。 */
    readonly sessionId: string;
    /** 「run 在途」判据（可选）：透传 build 分段检查点；命中沿 null 返回，调用方保留旧读数。 */
    readonly shouldBail?: () => boolean;
}

export class PromptUsageManager {
    /** 会话提示词输入组装（内部行 sessionPromptInputManager）。 */
    private get sessionPromptInputManager() { return CoreContainer.get("sessionPromptInputManager"); }

    /** 会话行读口（内部行 sessionRepository；agentConfig 的模型段）。 */
    private get sessionRepository() { return CoreContainer.get("sessionRepository"); }

    /** 会话累计读口（内部行 sessionUsageManager；占用计算的宿主）。 */
    private get sessionUsageManager() { return CoreContainer.get("sessionUsageManager"); }

    /** 按模型读写 token 估算累加器（内部行 tokenEstimatorStateManager；权重随读数带出）。 */
    private get tokenEstimatorStateManager() { return CoreContainer.get("tokenEstimatorStateManager"); }

    /**
   * 会话 token 读口：build → 模型解析 → contextUsage → 权重。build 分段弃权
   * （run 在途）沿 `Result.ok(null)`；已知失败沿 `Result.err`。
   */
    async estimateSession(params: EstimateSessionParams): Promise<Result<SessionTokenStats | null, AppError>> {
        const built = await this.sessionPromptInputManager.build({ projectId: params.projectId, sessionId: params.sessionId }, undefined, params.shouldBail != null ? { shouldBail: params.shouldBail } : undefined);
        if (!built.ok) {
            return Result.err(built.error);
        }
        const bundle = built.value;
        if (bundle != null) {
            const session = await this.sessionRepository.queryById(params.sessionId);
            if (!session.ok) {
                return Result.err(session.error);
            }
            const savedModelId = bundle.definition.model ?? session.value?.agentConfig?.modelId;
            const usage = await this.sessionUsageManager.contextUsage(params.sessionId, savedModelId ?? null, TokenFeatureBuckets.requestView({ system: bundle.input.system, history: bundle.input.messages }));
            if (!usage.ok) {
                return Result.err(usage.error);
            }
            const rates = savedModelId != null ? await this.tokenEstimatorStateManager.rates(savedModelId) : TokenEstimatorSolver.GPT_START_RATES;
            return Result.ok({ tokenCount: usage.value.tokenCount, contextWindow: usage.value.contextWindow ?? undefined, source: usage.value.source, savedModelId, rates });
        }
        return Result.ok(null);
    }
}
