/**
 * SQLite usage stats 仓储：`usage_record` / `llm_saved_model` / `chat_message`
 * 统计读口的 SQL 封装。SQL 全部走 `usage_stats.mapper.xml` 生成物，不写裸 SQL。
 *
 * @module domain/repo/chat/usage-stats/sqlite-usage-stats.repository
 */

import { SqlTemplateParser } from "@/internal/infra/sql-template/index.js";
import { UsageStatsSql } from "@/internal/generated/sql/chat/usage-stats/usage_stats.mapper.generated.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/template-helper.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { Row } from "@/internal/infra/tdbc/types.js";
import type { UsageStatsAggregateParams, UsageStatsRepository, UsageStatsRequestPageParams } from "../port/usage-stats.port.js";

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
export class SqliteUsageStatsRepository implements UsageStatsRepository {
    private readonly parser = new SqlTemplateParser();

    constructor(private readonly conn: TdbcConnection) {}

    async aggregate(params: UsageStatsAggregateParams): Promise<Row> {
        const rows = await TdbcTemplate.query<Row>(this.conn, this.parser, UsageStatsSql.aggregate, params);
        return rows[0] ?? ZERO_AGG_ROW;
    }

    /** nm-style: keep-public — UsageStatsRepository 端口方法（usage-stats.port.ts:33）；usage-stats.manager 单点经端口调用。 */
    async dailyBuckets(params: UsageStatsAggregateParams): Promise<Row[]> {
        return TdbcTemplate.query<Row>(this.conn, this.parser, UsageStatsSql.dailyBuckets, params);
    }

    /** nm-style: keep-public — UsageStatsRepository 端口方法（usage-stats.port.ts:36）；usage-stats.manager 单点经端口调用。 */
    async modelBreakdown(params: UsageStatsAggregateParams): Promise<Row[]> {
        return TdbcTemplate.query<Row>(this.conn, this.parser, UsageStatsSql.modelBreakdown, params);
    }

    /** nm-style: keep-public — UsageStatsRepository 端口方法（usage-stats.port.ts:39）；usage-stats.manager 单点经端口调用。 */
    async countRequestUsage(params: UsageStatsRequestPageParams): Promise<number> {
        const rows = await TdbcTemplate.query<{ n: number }>(this.conn, this.parser, UsageStatsSql.countRequestUsage, params);
        return Number(rows[0]?.n ?? 0);
    }

    async listRequestUsage(params: UsageStatsRequestPageParams): Promise<Row[]> {
        return TdbcTemplate.query<Row>(this.conn, this.parser, UsageStatsSql.listRequestUsage, params);
    }

    async listModels(): Promise<string[]> {
        const rows = await TdbcTemplate.query<{ vendor_model_id: string }>(this.conn, this.parser, UsageStatsSql.listModels, {});
        return rows.map((row) => String(row.vendor_model_id));
    }

    /** nm-style: keep-public — UsageStatsRepository 端口方法（usage-stats.port.ts:48）；usage-stats.manager 单点经端口调用。 */
    async lastRequest(sessionId: string): Promise<Row | undefined> {
        const rows = await TdbcTemplate.query<Row>(this.conn, this.parser, UsageStatsSql.lastRequest, { sessionId });
        return rows[0];
    }

    async visibleMessageCount(sessionId: string): Promise<number> {
        const rows = await TdbcTemplate.query<{ n: number }>(this.conn, this.parser, UsageStatsSql.visibleMessageCount, { sessionId });
        return Number(rows[0]?.n ?? 0);
    }

    /** nm-style: keep-public — UsageStatsRepository 端口方法（usage-stats.port.ts:54）；usage-stats.manager 单点经端口调用。 */
    async listAssistantMessageContents(sessionId: string): Promise<Row[]> {
        return TdbcTemplate.query<Row>(this.conn, this.parser, UsageStatsSql.listAssistantMessageContents, { sessionId });
    }
}
