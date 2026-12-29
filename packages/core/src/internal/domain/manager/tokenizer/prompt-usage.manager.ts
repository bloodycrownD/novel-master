/**
 * 会话 token 读口（chip / 指标条读数的编排壳）：转调 {@link SessionUsageManager}。
 *
 * 读数出自一份计算：build（会话提示词输入组装）→ 会话当前模型
 * （`ModelManager.queryBySession`）→
 * `SessionUsageManager.contextUsage`（provider 档基线真值 + 增量估算 /
 * heuristic 档整体估算）→ 权重随读数带出（两端流式指标条增量估算用）。
 * 读数单相，一次返回；弃权沿 null（run 在途，调用方保留旧读数）。
 *
 * @module domain/manager/tokenizer/prompt-usage.manager
 */

import type { AppError } from "@/api/common/errors/app-error.js";import type { SessionTokenStats } from "@/api/model/tokenizer/session-token-stats.js";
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

    /** 会话当前模型读口（内部行 modelManager；queryBySession 唯一实现所在）。 */
    private get modelManager() { return CoreContainer.get("modelManager"); }

    /** 会话累计读口（内部行 sessionUsageManager；占用计算的宿主）。 */
    private get sessionUsageManager() { return CoreContainer.get("sessionUsageManager"); }

    /** 按模型读写 token 估算累加器（内部行 tokenEstimatorStateManager；权重随读数带出）。 */
    private get tokenEstimatorStateManager() { return CoreContainer.get("tokenEstimatorStateManager"); }

    /**
   * 会话 token 读口：build → 模型解析 → contextUsage → 权重。build 分段弃权
   * （run 在途）沿 `Result.ok(null)`；已知失败沿 `Result.err`。
   */
    async estimateSession(params: EstimateSessionParams): Promise<Result<SessionTokenStats | null, AppError>> {
        const scope = { projectId: params.projectId, sessionId: params.sessionId };
        // 只有带弃权判据时才走可空返回的那一个重载；不带就拿到一定非空的产物。
        const built = params.shouldBail != null ? await this.sessionPromptInputManager.build(scope, undefined, { shouldBail: params.shouldBail }) : await this.sessionPromptInputManager.build(scope);
        if (!built.ok) {
            return Result.err(built.error);
        }
        const bundle = built.value;
        if (bundle != null) {
            const model = await this.modelManager.queryBySession(params.sessionId);
            if (!model.ok) {
                return Result.err(model.error);
            }
            const usage = await this.sessionUsageManager.contextUsage(params.sessionId, bundle.input, model.value);
            if (!usage.ok) {
                return Result.err(usage.error);
            }
            const rates = await this.tokenEstimatorStateManager.rates(model.value.id);
            return Result.ok({ tokenCount: usage.value.tokenCount, contextWindow: usage.value.contextWindow, source: usage.value.source, savedModelId: model.value.id, rates });
        }
        return Result.ok(null);
    }
}
