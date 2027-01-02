/**
 * 会话 token 读口（chip / 指标条读数的编排壳）：转调 {@link SessionUsageManager}。
 *
 * 读数出自一份计算：build（会话提示词输入组装）→ 会话当前模型
 * （`ModelManager.queryBySession`）→
 * `SessionUsageManager.contextUsage`（measured 档基线真值 + 增量估算 /
 * estimated 档整体估算）→ 权重随读数带出（两端流式指标条增量估算用）。
 *
 * 读口是在途请求：调用方不要这次读数时 `abort()`，正在跑的拼装在它的检查点停下，结果落「已取消」、
 * 不交读数，旧读数由调用方保留。读会话行、定义与工具解析、模型解析、占用计算没有检查点：按停落在它们里面的，
 * 等那一步跑完再交还中断。
 *
 * @module domain/manager/tokenizer/prompt-usage.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { SessionTokenStats } from "@/api/model/tokenizer/session-token-stats.js";
import { Result } from "@/api/common/errors/result.js";
import { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { Interrupt, Outcome } from "@/api/common/errors/outcome.js";
import { Cancelled, Completed } from "@/api/common/errors/outcome.js";
import { CoreContainer } from "@/api/registry/core-container.js";

export class PromptUsageManager {
    /** 提示词输入（内部行 promptInputManager）：占用读数经它的读口入口 build 取到拼好的输入。 */
    private get promptInput() { return CoreContainer.get("promptInputManager"); }

    /** 回合工具解析（内部行 turnToolManager）：按会话解析定义与这一步的工具实体。 */
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
// nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get agentManager() { return CoreContainer.get("agentManager"); }
    private get turnToolManager() { return CoreContainer.get("turnToolManager"); }

    /** 会话仓储（estimateSession 入口按 sessionId 读一次会话行）。 */
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get sessionRepository() { return CoreContainer.get("sessionRepository"); }

    /** 会话当前模型读口（内部行 modelManager；queryBySession 唯一实现所在）。 */
    private get modelManager() { return CoreContainer.get("modelManager"); }

    /** 会话累计读口（内部行 sessionUsageManager；占用计算的宿主）。 */
    private get sessionUsageManager() { return CoreContainer.get("sessionUsageManager"); }

    /** 按模型读写 token 估算累加器（内部行 tokenEstimatorStateManager；权重随读数带出）。 */
    private get tokenEstimatorStateManager() { return CoreContainer.get("tokenEstimatorStateManager"); }

    /** 会话 token 读口：读会话行一次 → build → 模型解析 → contextUsage → 权重。已知失败沿结果的 `Result.err`。 */
    estimateSession(sessionId: string): InFlightRequest<Result<SessionTokenStats, AppError>> {
        let stopped = false;
        let inner: InFlightRequest<unknown> | null = null;
        const computed = (async (): Promise<Result<SessionTokenStats, AppError> | Interrupt> => {
            // nm-style: keep-branch — 起工前的取消检查点：已按停就原样交还中断，不读任何东西。
            if (stopped) {
                return new Cancelled("user-stop");
            }
            const found = await this.sessionRepository.queryById(sessionId, { deleted: false });
            if (!found.ok) {
                return Result.err(found.error);
            }
            if (found.value == null) {
                return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
            }
            const definition = await this.agentManager.queryDefinitionBySession(found.value);
            if (!definition.ok) {
                return Result.err(definition.error);
            }
            const turnTools = await this.turnToolManager.queryTurnTools(found.value, definition.value);
            if (!turnTools.ok) {
                return Result.err(turnTools.error);
            }
            // 拼装是这份读数里唯一有检查点的活：握住它，按停时按下它的 abort()，等它落定后本侧已停就不交它的结果。
            const building = this.promptInput.build(found.value, undefined, { definition: definition.value, tools: turnTools.value });
            if (stopped) {
                building.abort();
            } else {
                inner = building;
                const release = () => { if (inner === building) inner = null; };
                building.result.then(release, release);
            }
            const builtOutcome = await building.result;
            // 落定后本侧已停就不交它的结果。
            if (stopped) {
                return new Cancelled("user-stop");
            }
            if (builtOutcome.kind === "failed") {
                return Result.err(builtOutcome.error);
            }
            // nm-style: keep-branch — 拼装被取消的分支原样交还，同纯传错；其后是读数主体。
            if (builtOutcome.kind !== "completed") {
                return builtOutcome;
            }
            const built = builtOutcome.value;
            if (!built.ok) {
                return Result.err(built.error);
            }
            const model = await this.modelManager.queryBySession(found.value);
            if (!model.ok) {
                return Result.err(model.error);
            }
            const usage = await this.sessionUsageManager.contextUsage(sessionId, built.value.input, model.value);
            if (!usage.ok) {
                return Result.err(usage.error);
            }
            const rates = await this.tokenEstimatorStateManager.rates(model.value.id);
            // 后三步没有检查点：按停落在它们里面的，跑完后在这里交还中断、不交读数。
            if (stopped) {
                return new Cancelled("user-stop");
            }
            return Result.ok(new SessionTokenStats(usage.value, model.value, rates));
        })();
        return {
            result: computed.then((value): Outcome<Result<SessionTokenStats, AppError>> => "kind" in value ? value : new Completed(value)),
            abort: () => {
                stopped = true;
                inner?.abort();
            },
        };
    }
}
