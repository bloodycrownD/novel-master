/**
 * SQLite usage stats 仓储：`usage_record` / `llm_saved_model` / `chat_message`
 * 统计读口的 SQL 封装。SQL 全部走 `usage_stats.mapper.xml` 生成物，不写裸 SQL。
 *
 * @module domain/repo/usage-stats/sqlite-usage-stats.repository
 */

import { UsageStatsSql } from "@/internal/generated/sql/chat/usage-stats/usage_stats.mapper.generated.js";
import type { Row } from "@/api/driver/tdbc.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { UsageStatsAggregateParams, UsageStatsPort, UsageStatsRequestPageParams } from "../port/usage-stats.port.js";

/** 空桶的零值聚合行（DST 空钟点桶直接复用，省一次查询）。 */
const ZERO_AGG_ROW: Row = {
    calls: 0,
    prompt_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
    cache_read_tokens: 0,
    cache_creation_tokens: 0,
    billed_input_tokens: 0,
    avg_first_token_ms: null,
    avg_tokens_per_second: null,
};

/** TDBC-backed usage stats 仓储（usage_stats.mapper 的唯一消费方）。 */
export class SqliteUsageStatsRepository extends BaseRepository implements UsageStatsPort {
    async aggregate(params: UsageStatsAggregateParams): Promise<Result<Row, AppError>> {
        const rows = await this.tdbcTemplate.query<Row>(UsageStatsSql.aggregate, params);
        return Result.ok(rows[0] ?? ZERO_AGG_ROW);
    }

    /** nm-style: keep-public — UsageStatsPort 端口方法（usage-stats.port.ts:33）；usage-stats.manager 单点经端口调用。 */
    async dailyBuckets(params: UsageStatsAggregateParams): Promise<Result<Row[], AppError>> {
        const rows = await this.tdbcTemplate.query<Row>(UsageStatsSql.dailyBuckets, params);
        return Result.ok(rows);
    }

    /** nm-style: keep-public — UsageStatsPort 端口方法（usage-stats.port.ts:36）；usage-stats.manager 单点经端口调用。 */
    async modelBreakdown(params: UsageStatsAggregateParams): Promise<Result<Row[], AppError>> {
        const rows = await this.tdbcTemplate.query<Row>(UsageStatsSql.modelBreakdown, params);
        return Result.ok(rows);
    }

    /** nm-style: keep-public — UsageStatsPort 端口方法（usage-stats.port.ts:39）；usage-stats.manager 单点经端口调用。 */
    async countRequestUsage(params: UsageStatsRequestPageParams): Promise<Result<number, AppError>> {
        const rows = await this.tdbcTemplate.query<{ n: number }>(UsageStatsSql.countRequestUsage, params);
        return Result.ok(Number(rows[0]?.n ?? 0));
    }

    async listRequestUsage(params: UsageStatsRequestPageParams): Promise<Result<Row[], AppError>> {
        const rows = await this.tdbcTemplate.query<Row>(UsageStatsSql.listRequestUsage, params);
        return Result.ok(rows);
    }

    async listModels(): Promise<Result<string[], AppError>> {
        const rows = await this.tdbcTemplate.query<{ vendor_model_id: string }>(UsageStatsSql.listModels, {});
        return Result.ok(rows.map((row) => String(row.vendor_model_id)));
    }

    /** nm-style: keep-public — UsageStatsPort 端口方法（usage-stats.port.ts:48）；usage-stats.manager 单点经端口调用。 */
    async lastRequest(sessionId: string): Promise<Result<Row | undefined, AppError>> {
        const rows = await this.tdbcTemplate.query<Row>(UsageStatsSql.lastRequest, { sessionId });
        return Result.ok(rows[0]);
    }

    async visibleMessageCount(sessionId: string): Promise<Result<number, AppError>> {
        const rows = await this.tdbcTemplate.query<{ n: number }>(UsageStatsSql.visibleMessageCount, { sessionId });
        return Result.ok(Number(rows[0]?.n ?? 0));
    }

    /** nm-style: keep-public — UsageStatsPort 端口方法（usage-stats.port.ts:54）；usage-stats.manager 单点经端口调用。 */
    async listAssistantMessageContents(sessionId: string): Promise<Result<Row[], AppError>> {
        const rows = await this.tdbcTemplate.query<Row>(UsageStatsSql.listAssistantMessageContents, { sessionId });
        return Result.ok(rows);
    }
}
