/**
 * 会话 token 读口（chip / 指标条读数的编排壳）：转调 {@link SessionUsageManager}。
 *
 * 读数出自一份计算：build（会话提示词输入组装）→ 会话当前模型
 * （`ModelManager.queryBySession`）→
 * `SessionUsageManager.contextUsage`（measured 档基线真值 + 增量估算 /
 * estimated 档整体估算）→ 权重随读数带出（两端流式指标条增量估算用）。
 *
 * 读口是在途请求：调用方不要这次读数时 `abort()`，结果落 `Replaced`、旧读数由调用方保留。
 * 计算本身只有几毫秒、没有中途检查点——按停只是让结果立刻落定，跑完的那份就地丢弃。
 *
 * @module domain/manager/tokenizer/prompt-usage.manager
 */

import type { SessionScope } from "@/api/model/session/session-scope.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { SessionTokenStats } from "@/api/model/tokenizer/session-token-stats.js";
import { Result } from "@/api/common/errors/result.js";
import { Completed, Replaced } from "@/api/common/errors/outcome.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { CoreContainer } from "@/api/registry/core-container.js";

type SessionTokenRead = Result<SessionTokenStats, AppError>;

export class PromptUsageManager {
    /** 会话提示词输入组装（内部行 sessionPromptInputManager）。 */
    private get sessionPromptInputManager() { return CoreContainer.get("sessionPromptInputManager"); }

    /** 会话当前模型读口（内部行 modelManager；queryBySession 唯一实现所在）。 */
    private get modelManager() { return CoreContainer.get("modelManager"); }

    /** 会话累计读口（内部行 sessionUsageManager；占用计算的宿主）。 */
    private get sessionUsageManager() { return CoreContainer.get("sessionUsageManager"); }

    /** 按模型读写 token 估算累加器（内部行 tokenEstimatorStateManager；权重随读数带出）。 */
    private get tokenEstimatorStateManager() { return CoreContainer.get("tokenEstimatorStateManager"); }

    /** 会话 token 读口：build → 模型解析 → contextUsage → 权重。已知失败沿结果的 `Result.err`。 */
    estimateSession(params: SessionScope): InFlightRequest<SessionTokenRead> {
        const controller = new AbortController();
        const replaced = new Promise<Outcome<SessionTokenRead>>((resolve) => controller.signal.addEventListener("abort", () => resolve(new Replaced()), { once: true }));
        return { result: Promise.race([this.read(params).then((value) => new Completed(value)), replaced]), abort: () => controller.abort() };
    }

    // nm-style: keep-public — 读口必须同步交出在途请求，计算体只能另成一个异步方法，内联不了。
    private async read(params: SessionScope): Promise<SessionTokenRead> {
        const built = await this.sessionPromptInputManager.build({ projectId: params.projectId, sessionId: params.sessionId });
        if (!built.ok) {
            return Result.err(built.error);
        }
        const model = await this.modelManager.queryBySession(params.sessionId);
        if (!model.ok) {
            return Result.err(model.error);
        }
        const usage = await this.sessionUsageManager.contextUsage(params.sessionId, built.value.input, model.value);
        if (!usage.ok) {
            return Result.err(usage.error);
        }
        const rates = await this.tokenEstimatorStateManager.rates(model.value.id);
        return Result.ok({ tokenCount: usage.value.tokenCount, contextWindow: usage.value.contextWindow, source: usage.value.source, savedModelId: model.value.id, rates });
    }
}
