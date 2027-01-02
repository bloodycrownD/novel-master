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
 *   找不到——回滚、截尾、压缩隐藏都会造成）→ `heuristic` 档：对调用方传入的请求视图
 *   整体估算；
 * - 权重按模型向 {@link TokenEstimatorStateManager.rates} 要（没学过即 gpt
 *   起点权重）；`contextWindow` 取模型设置，没有模型或未设置为 null。
 *
 * 可见上下文重建走 {@link PromptInputManager.build}（与 real prompt
 * 同源的组装链），估算走 `TokenFeatureBuckets`（九桶特征 + 权重折算）。
 *
 * @module domain/manager/usage/session-usage
 */

import { TokenFeatureBuckets } from "@/api/common/token-estimate/token-feature-buckets.js";
import type { LlmRequestContent } from "@/api/model/llm/index.js";
import type { Model } from "@/api/model/provider/model.js";
import type { ContextUsage, SessionUsageSummary } from "@/internal/domain/model/chat/usage-stats.js";
import { TokenEstimatorSolver } from "@/internal/infra/token-estimator/logic/token-estimator-solver.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

export class SessionUsageManager extends BaseManager {
    protected readonly row = "sessionUsageManager";

    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get sessionRepository() { return this.container.get("sessionRepository"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get modelManager() { return this.container.get("modelManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get usageRecordRepository() { return this.container.get("usageRecordRepository"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get promptInput() { return this.container.get("promptInputManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get turnToolManager() { return this.container.get("turnToolManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get agentManager() { return this.container.get("agentManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get messageManager() { return this.container.get("messageManager"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get tokenEstimatorStateManager() { return this.container.get("tokenEstimatorStateManager"); }

    /**
     * 会话累计：可见消息数、工具调用数（可见消息里的 `tool_use` 块现算）、
     * 上下文占用。模型取会话当前模型（智能体定义 pin 的模型优先，会话记录的 modelId 兜底）。
     * 占用按与真实请求同源的口径算：先把这一步真正要发的请求拼出来再数；两个计数读可见消息。
     */
    async sessionSummary(sessionId: string): Promise<Result<SessionUsageSummary, AppError>> {
        const sessionFound = await this.sessionRepository.queryById(sessionId);
        if (!sessionFound.ok) {
            return Result.err(sessionFound.error);
        }
        const session = sessionFound.value;
        if (session == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        // 先按会话解析定义，再解析这一步的工具实体，然后才拼提示词输入。
        const definition = await this.agentManager.queryDefinitionBySession(session);
        if (!definition.ok) {
            return Result.err(definition.error);
        }
        const turnTools = await this.turnToolManager.queryTurnTools(session, definition.value);
        if (!turnTools.ok) {
            return Result.err(turnTools.error);
        }
        // 这份读数从不按停 build，它只会交回完成分支；交回了别的分支说明拼装侧违约。
        const outcome = await this.promptInput.build(session, undefined, definition.value, turnTools.value).result;
        // nm-style: keep-branch — 违约分支只能早退，改成肯定条件会把后面整段缩进一层。
        if (outcome.kind !== "completed") {
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", {detail: "prompt input build settled without completing"}));
        }
        const built = outcome.value;
        if (!built.ok) {
            return Result.err(built.error);
        }
        const request = built.value;
        const model = await this.modelManager.queryBySession(session);
        if (!model.ok) {
            return Result.err(model.error);
        }
        const usage = await this.contextUsage(sessionId, request, model.value);
        if (!usage.ok) {
            return Result.err(usage.error);
        }
        const visible = await this.messageManager.queryByParams({ sessionId, hidden: false });
        if (!visible.ok) {
            return Result.err(visible.error);
        }
        let toolUseCount = 0;
        for (const message of visible.value) {
            for (const block of message.content) {
                if (block.type === "tool_use") { toolUseCount += 1; }
            }
        }
        return Result.ok({ visibleMessageCount: visible.value.length, toolUseCount, contextUsage: usage.value });
    }

    /**
     * 上下文占用读数。`content` 是一份请求内容，与发给服务商、发给权重拟合的是同一个东西；
     * 没有工具定义可给的调用方（用量弹窗、预览）只传提示词输入，读数就不含工具段。
     * `model` 是本次要用的模型，窗口、权重、账本基线都按它取；会话没配模型由调用方自己处理，
     * 本读口不接空模型。
     * 归一失败（usage 脏数据）或锚点序号已不在可见消息里的基线按不可用处理，落 heuristic 档。
     */
    async contextUsage(sessionId: string, content: LlmRequestContent, model: Model): Promise<Result<ContextUsage, AppError>> {
        const contextWindow = model.settings.contextWindowTokens;
        const rates = await this.tokenEstimatorStateManager.rates(model.id);
        const anchorFound = await this.usageRecordRepository.queryLatestWithModel(sessionId, model.vendorModelId);
        if (!anchorFound.ok) {
            return Result.err(anchorFound.error);
        }
        const anchor = anchorFound.value;
        const anchorSeq = anchor != null && anchor.seq > 0 ? anchor.seq : null;
        const protocol = anchor?.provider ?? "";
        const base = anchor?.usage != null ? TokenEstimatorSolver.normalizeInputTokens(protocol, anchor.usage) : null;
        if (anchorSeq != null && base != null && content.messages.some((m) => m.seq === anchorSeq)) {
            const tail = content.messages.filter((m) => m.seq != null && m.seq >= anchorSeq);
            const delta = Math.round(TokenFeatureBuckets.estimateFeatures(TokenFeatureBuckets.extractFeatures({ messages: tail }), rates));
            return Result.ok({ tokenCount: base + delta, contextWindow, source: "measured" });
        }
        const tokenCount = Math.max(1, Math.round(TokenFeatureBuckets.estimateFeatures(TokenFeatureBuckets.extractFeatures(content), rates)));
        return Result.ok({ tokenCount, contextWindow, source: "estimated" });
    }
}
