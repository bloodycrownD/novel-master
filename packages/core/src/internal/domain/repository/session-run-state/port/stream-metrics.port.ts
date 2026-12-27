/**
 * 流式指标仓储端口（session kkv `stream_metrics` 域的读写清）。
 *
 * @module domain/repo/session-run-state/stream-metrics.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/**
 * `stream_metrics` 域的读写契约：单键存「上次生成」冻结的末值速率快照
 * （JSON，见 `domain/format/stream-final-rate`）。纯展示派生值——行缺失/损坏
 * 即省略速率段，不影响任何账本语义；会话删除随 `clearSession` 整表清掉。
 */
export interface StreamMetricsRepositoryPort {
    /** 读该会话冻结的末值速率快照；缺行返回 `Result.ok(null)`。 */
    query(sessionId: string): Promise<Result<string | null, AppError>>;

    /** 覆盖写速率快照（run 收尾冻结一次）。 */
    save(sessionId: string, value: string): Promise<Result<void, AppError>>;

    /** 删掉上一轮残留（本轮无速率时必须清，否则水合把旧速率拼到本轮）。 */
    clear(sessionId: string): Promise<Result<void, AppError>>;
}
