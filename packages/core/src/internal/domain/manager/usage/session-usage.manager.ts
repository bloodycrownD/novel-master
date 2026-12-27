/**
 * 会话累计读口：可见消息数、工具调用数（现算）、上下文占用。
 *
 * 占用的算法（与弹窗、指标条、压缩阈值共用同一份计算）：
 * - 基线：用量账本 `usage_record` 里该会话最新一条 `model_name` 等于当前模型
 *   vendor id、`message_seq` 非空的记录（`usageRecordRepository.queryLatestWithModel`，
 *   直接查账本、无缓存、无失效挂点）；`message_seq` 是那次响应消息自己的序号，拿它当锚点；
 * - 查到基线且锚点序号仍在可见消息里 → `provider` 档：`tokenCount = 归一输入
 *   token + 锚点序号起可见消息的增量估算`（基线的 usage 是那次请求的输入真值，
 *   归一协议取账本行的 `provider` 列；回复正文从锚点序号起计入增量）；
 * - 锚点失效（账本没有匹配行、`message_seq` 为空，或锚点序号在可见消息里已经
 *   找不到——回滚、截尾、压缩隐藏都会造成）→ `heuristic` 档：对传入 prompt
 *   （缺省重建会话当前可见上下文）整体估算；
 * - 权重按模型向 {@link TokenEstimatorStateManager.rates} 要（没学过即 gpt
 *   起点权重）；`contextWindow` 取模型设置，没有模型或未设置为 null。
 *
 * 可见上下文重建走 {@link SessionPromptInputManager.build}（与 real prompt
 * 同源的组装链），估算走 `TokenFeatureBuckets`（九桶特征 + 权重折算）。
 *
 * @module domain/manager/usage/session-usage
 */

import { TOKEN_ESTIMATE_START_RATES, TokenFeatureBuckets, type TokenEstimateRequestView } from "@/api/common/token-estimate/token-feature-buckets.js";
import { ModelSettings } from "@/api/model/provider/model-settings.js";
import { MessageUsage } from "@/api/model/message/message-usage.js";
import type { ContextUsage, SessionUsageSummary } from "@/internal/domain/model/chat/usage-stats.js";
import { TokenEstimatorSolver } from "@/internal/infra/token-estimator/logic/token-estimator-solver.js";
import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { assert } from "@/api/common/util/assert.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

export class SessionUsageManager extends BaseManager {
    protected readonly row = "sessionUsageManager";

    private get sessionRepository() { return this.container.get("sessionRepository"); }
    private get modelRepository() { return this.container.get("modelRepository"); }
    private get modelManager() { return this.container.get("modelManager"); }
    // nm-style: keep-public — 依赖取值属性按 nm-tmp-rule 3.11 统一写法，单点使用也照写。
    private get usageRecordRepository() { return this.container.get("usageRecordRepository"); }
    private get sessionPromptInputManager() { return this.container.get("sessionPromptInputManager"); }
    private get tokenEstimatorStateManager() { return this.container.get("tokenEstimatorStateManager"); }

    /**
   * 会话累计：可见消息数、工具调用数（可见消息里的 `tool_use` 块现算）、
   * 上下文占用。模型取会话当前模型（智能体定义 pin 的模型优先，会话记录的 modelId 兜底）。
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
            const model = await this.modelManager.queryBySession(sessionId);
            if (!model.ok && !AppErrorOps.is(model.error, "AGENT_MODEL_NOT_SET")) {
                return Result.err(model.error);
            }
            const usage = await this.contextUsage(sessionId, model.ok ? model.value.id : null, TokenFeatureBuckets.requestView({ system: bundle.input.system, history: bundle.input.messages }));
            if (!usage.ok) {
                return Result.err(usage.error);
            }
            let toolUseCount = 0;
            for (const message of bundle.ctx.messages) {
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
     * （usage 脏数据）或锚点序号已不在可见消息里的基线按不可用处理，落 heuristic 档。
     */
    async contextUsage(sessionId: string, savedModelId: string | null, prompt?: TokenEstimateRequestView): Promise<Result<ContextUsage, AppError>> {
        const modelFound = savedModelId == null ? Result.ok(null) : await this.modelRepository.queryById({ id: savedModelId });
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
        const rates = savedModelId != null ? await this.tokenEstimatorStateManager.rates(savedModelId) : TOKEN_ESTIMATE_START_RATES;
        const anchorFound = model == null ? Result.ok(null) : await this.usageRecordRepository.queryLatestWithModel(sessionId, model.vendorModelId);
        if (!anchorFound.ok) {
            return Result.err(anchorFound.error);
        }
        const anchor = anchorFound.value;
        const anchorSeq = anchor != null && anchor.message_seq != null ? Number(anchor.message_seq) : null;
        const usage = anchor == null ? undefined : MessageUsage.fromRow(anchor);
        const protocol = anchor == null || anchor.provider == null ? "" : String(anchor.provider);
        const base = usage != null ? TokenEstimatorSolver.normalizeInputTokens(protocol, usage) : null;
        if (anchorSeq != null && base != null && view.messages.some((m) => m.seq === anchorSeq)) {
            const tail = view.messages.filter((m) => m.seq != null && m.seq >= anchorSeq);
            const delta = Math.round(TokenFeatureBuckets.estimateFeatures(TokenFeatureBuckets.extractFeatures({ messages: tail }), rates));
            return Result.ok({ tokenCount: base + delta, contextWindow, source: "provider" });
        }
        const tokenCount = Math.max(1, Math.round(TokenFeatureBuckets.estimateFeatures(TokenFeatureBuckets.extractFeatures(view), rates)));
        return Result.ok({ tokenCount, contextWindow, source: "heuristic" });
    }
}
