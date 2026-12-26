/**
 * 会话累计读口：可见消息数、工具调用数（现算）、上下文占用。
 *
 * 占用的算法（与弹窗、指标条、压缩阈值共用同一份计算）：
 * - 基线：消息表里该会话最新一条可见、带 usage、`model_name` 等于当前模型
 *   vendor id 的助手消息（`messageRepository.queryLatestWithUsage`，直接查表，
 *   无缓存、无失效挂点）；
 * - 查到基线 → `provider` 档：`tokenCount = 归一输入 token + 基线序号起可见
 *   消息的增量估算`（基线的 usage 是那次请求的输入真值，回复正文从基线序号
 *   起计入增量）；
 * - 查不到 → `heuristic` 档：对传入 prompt（缺省重建会话当前可见上下文）
 *   整体估算；
 * - 权重按模型向 {@link TokenEstimatorStateManager.rates} 要（没学过即 gpt
 *   起点权重）；`contextWindow` 取模型设置，没有模型或未设置为 null。
 *
 * 可见上下文重建走 {@link SessionPromptInputManager.build}（与 real prompt
 * 同源的组装链），估算走 `TokenFeatureBuckets`（九桶特征 + 权重折算）。
 *
 * @module domain/manager/usage/session-usage
 */

import { TOKEN_ESTIMATE_BUCKETS, TokenFeatureBuckets, type TokenEstimateRates, type TokenFeatureVector, type TokenEstimateRequestView } from "@/api/common/token-estimate/token-feature-buckets.js";
import { ModelSettings } from "@/api/model/provider/model-settings.js";
import type { StoredNovelMasterChatMessage } from "@/api/model/message/message.js";
import type { ContextUsage, SessionUsageSummary } from "@/internal/domain/model/chat/usage-stats.js";
import { TokenEstimatorSolver } from "@/internal/infra/token-estimator/logic/token-estimator-solver.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { assert } from "@/api/common/util/assert.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/** 特征向量按权重折算 token；权重下限截 0（病态拟合出负权重时，更多文本不能估出更少）。 */
function estimateFeatures(features: TokenFeatureVector, rates: TokenEstimateRates): number {
    let sum = 0;
    for (const bucket of TOKEN_ESTIMATE_BUCKETS) { sum += Math.max(0, rates[bucket]) * features[bucket]; }
    return sum;
}

export class SessionUsageManager extends BaseManager {
    protected readonly row = "sessionUsageManager";

    private get sessionRepository() { return this.container.get("sessionRepository"); }
    private get modelRepository() { return this.container.get("modelRepository"); }
    private get messageRepository() { return this.container.get("messageRepository"); }
    private get sessionPromptInputManager() { return this.container.get("sessionPromptInputManager"); }
    private get tokenEstimatorStateManager() { return this.container.get("tokenEstimatorStateManager"); }

    /**
   * 会话累计：可见消息数、工具调用数（全部消息含 hidden 的 `tool_use` 块现算——
   * 压缩隐藏不抹历史）、上下文占用。模型取会话当前模型（`definition.model ?? agentConfig.modelId`）。
   */
    async sessionSummary(sessionId: string): Promise<Result<SessionUsageSummary, AppError>> {
        const sessionFound = await this.sessionRepository.queryById(sessionId);
        if (!sessionFound.ok) {
            return Result.err(sessionFound.error);
        }
        const session = sessionFound.value;
        if (session != null) {
            const built = await this.sessionPromptInputManager.build({ projectId: session.projectId, sessionId });
            if (!built.ok) {
                return Result.err(built.error);
            }
            const bundle = built.value;
            assert(bundle != null, "sessionSummary：未传 shouldBail 的 build 不产生弃权产物");
            const usage = await this.contextUsage(sessionId, bundle.definition.model ?? session.agentConfig?.modelId ?? "", TokenFeatureBuckets.requestView({ system: bundle.input.system, history: bundle.input.messages }));
            if (!usage.ok) {
                return Result.err(usage.error);
            }
            const allFound = await this.messageRepository.queryByParams({ sessionId });
            if (!allFound.ok) {
                return Result.err(allFound.error);
            }
            let toolUseCount = 0;
            for (const message of allFound.value) {
                for (const block of message.content) {
                    if (block.type === "tool_use") { toolUseCount += 1; }
                }
            }
            return Result.ok({ visibleMessageCount: bundle.ctx.messages.length, toolUseCount, contextUsage: usage.value });
        }
        return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
    }

    /**
   * 上下文占用读数。`prompt` 传了就用（调用方拿到的「本轮实际要发的请求视图」，
   * 含 tools 段时与 API 口径可比）；缺省重建会话当前可见上下文。归一失败
   * （usage 脏数据）的基线按不可用处理，落 heuristic 档。
   */
    async contextUsage(sessionId: string, savedModelId: string, prompt?: TokenEstimateRequestView): Promise<Result<ContextUsage, AppError>> {
        const modelFound = await this.modelRepository.queryById({ id: savedModelId });
        if (!modelFound.ok) {
            return Result.err(modelFound.error);
        }
        const model = modelFound.value;
        const windowTokens = model != null ? ModelSettings.contextWindowTokens(model.settings) : 0;
        const contextWindow = windowTokens > 0 ? windowTokens : null;
        let view = prompt;
        if (view == null) {
            const sessionFound = await this.sessionRepository.queryById(sessionId);
            if (!sessionFound.ok) {
                return Result.err(sessionFound.error);
            }
            const session = sessionFound.value;
            if (session != null) {
                const built = await this.sessionPromptInputManager.build({ projectId: session.projectId, sessionId });
                if (!built.ok) {
                    return Result.err(built.error);
                }
                const bundle = built.value;
                assert(bundle != null, "contextUsage：未传 shouldBail 的 build 不产生弃权产物");
                view = TokenFeatureBuckets.requestView({ system: bundle.input.system, history: bundle.input.messages });
            } else {
                return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
            }
        }
        const rates = await this.tokenEstimatorStateManager.rates(savedModelId);
        let anchor: StoredNovelMasterChatMessage | null = null;
        if (model != null) {
            const anchorFound = await this.messageRepository.queryLatestWithUsage(sessionId, model.vendorModelId);
            if (!anchorFound.ok) {
                return Result.err(anchorFound.error);
            }
            anchor = anchorFound.value;
        }
        if (anchor != null && anchor.usage != null) {
            const base = TokenEstimatorSolver.normalizeInputTokens(anchor.provider ?? "", anchor.usage);
            if (base != null) {
                const anchorSeq = anchor.seq;
                const tail = view.messages.filter((m) => m.seq != null && m.seq >= anchorSeq);
                const delta = Math.round(estimateFeatures(TokenFeatureBuckets.extractFeatures({ messages: tail }), rates));
                return Result.ok({ tokenCount: base + delta, contextWindow, source: "provider" });
            }
        }
        const tokenCount = Math.max(1, Math.round(estimateFeatures(TokenFeatureBuckets.extractFeatures(view), rates)));
        return Result.ok({ tokenCount, contextWindow, source: "heuristic" });
    }
}
