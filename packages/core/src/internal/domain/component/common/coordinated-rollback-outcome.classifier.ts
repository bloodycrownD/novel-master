/**
 * 协调式写的回滚结果归集（纯逻辑件；r2-async 账本归位）。
 *
 * 流程编排本体（按序执行、失败逆序回滚的协调器 `CoordinatedWrite`）住
 * `internal/domain/manager/common/coordinated-write.manager.ts`——协调（写入、
 * 失败回滚、与别的写入的先后）是流程编排，归管理器；本组件只留协调结束后
 * 能同步算的部分：把「单步回滚失败清单 + 根因」归集成最终 `Result` 的判定。
 *
 * ## 归集规则
 * 注意哦，这不是真正的 ACID 事务——回滚本身也可能失败。回滚完成后系统状态
 * 已变（部分步骤已撤销），此时转 `Result` 是对现状的诚实标记而非吞并
 * （error-matrix-final §一.2）。回滚阶段有失败时返回 `INFRA_ROLLBACK_DEGRADED`
 * （根因挂 `cause`、回滚失败清单进 details），上层据此分级告警；未知根因
 * （非 AppError）返回 `INFRA_UNEXPECTED_ERROR`（cause 透传）；已知业务失败沿
 * `Result.err` 原样返回。全函数纯 Result，不抛异常哨兵。
 *
 * @module domain/component/common/coordinated-rollback-outcome.classifier
 */

import {Result} from "@/api/common/errors/result.js";
import {AppError} from "@/api/common/errors/app-error.js";

/** 单步回滚失败记录：步骤名（仅用于错误上下文）+ 失败物。 */
export interface RollbackFailure {
    /** 步骤名，仅用于错误上下文，便于排查。 */
    step: string;
    /** 回滚动作的失败物（Err 里的 AppError，或回滚抛出的未知异常）。 */
    error: unknown;
}

/**
 * 回滚结果归集：单步回滚失败清单非空 → `INFRA_ROLLBACK_DEGRADED`（根因挂
 * `cause`、清单进 details）；清单为空且根因非 AppError → `INFRA_UNEXPECTED_ERROR`
 * （cause 透传，不伪装成业务失败）；否则已知根因沿 `Result.err` 原样返回。
 *
 * 命名说明：文件名 PascalCase（CoordinatedWrite）与管理器层协调器类同名，
 * 按内容主体起名区分（nm-code-style §9.7）。
 */
export const CoordinatedRollbackOutcomeClassifier = {
    /**
   * 把单步回滚失败清单与根因归集成最终 `Result`（唯一消费方是管理器层的逆序回滚段）。
   *
   * nm-style: keep-public — 组件层的纯归集件（四层规矩：不带异步的纯计算住组件、
   * 异步编排住管理器）；内联进管理器即拆除这一分层。
   */
    collect: (rollbackErrors: readonly RollbackFailure[], rootCause: unknown): Result<void, AppError> => {
        // 回滚完成后系统状态已变（部分步骤已撤销），此时转 Result 是对现状的诚实
        // 标记而非吞并（error-matrix-final §一.2）。
        if (rollbackErrors.length > 0) {
            const causeText = rootCause instanceof Error ? rootCause.message : String(rootCause);
            const steps = rollbackErrors.map((entry) => entry.step).join(", ") || "<无>";
            return Result.err(new AppError("INFRA_ROLLBACK_DEGRADED", {causeText, steps, rollbackErrors}, {cause: rootCause}));
        }
        // 未知异常（非 AppError）：不塞业务 key，以 INFRA_UNEXPECTED_ERROR + cause 显式标记未知。
        if (!(rootCause instanceof AppError)) {
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", {}, {cause: rootCause}));
        }
        return Result.err(rootCause);
    },
} as const;
