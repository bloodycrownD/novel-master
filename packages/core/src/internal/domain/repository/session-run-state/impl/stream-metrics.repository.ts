/**
 * 流式指标仓储（session kkv `stream_metrics` 域的主人）。
 *
 * 域名与键名是「数据存在哪」的细节，只有本仓储自己知道（私有常量，不公开导出）；
 * stream_metrics 域不在 file_cache 分流分支，经 `TdbcTemplate` 走旧表语句
 * `SessionKkvSql` 即可。
 *
 * @module domain/repo/session-run-state/stream-metrics.repository
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SessionKkvSql } from "@/internal/generated/sql/session-kkv/session_kkv.mapper.generated.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { StreamMetricsRepositoryPort } from "../port/stream-metrics.port.js";

/** stream_metrics 域：「上次生成」冻结的末值速率快照（纯展示派生值）。 */
const SESSION_KKV_DOMAIN_STREAM_METRICS = "stream_metrics" as const;
/** stream_metrics 域单键：run 收尾冻结的末值速率快照（JSON）。 */
const STREAM_METRICS_FINAL_RATE_KEY = "finalRate" as const;

export class StreamMetricsRepository extends BaseRepository implements StreamMetricsRepositoryPort {
    async query(sessionId: string): Promise<Result<string | null, AppError>> {
        const rows = await this.tdbcTemplate.query(SessionKkvSql.getByKey, { sessionId, domain: SESSION_KKV_DOMAIN_STREAM_METRICS, key: STREAM_METRICS_FINAL_RATE_KEY });
        if (rows.length === 0) {
            return Result.ok(null);
        }
        return Result.ok(String(rows[0]!.value));
    }

    async save(sessionId: string, value: string): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(SessionKkvSql.upsert, { sessionId, domain: SESSION_KKV_DOMAIN_STREAM_METRICS, key: STREAM_METRICS_FINAL_RATE_KEY, value });
        return Result.ok(undefined);
    }

    async clear(sessionId: string): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(SessionKkvSql.deleteLegacyByKey, { sessionId, domain: SESSION_KKV_DOMAIN_STREAM_METRICS, key: STREAM_METRICS_FINAL_RATE_KEY });
        return Result.ok(undefined);
    }
}
