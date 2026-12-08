/**
 * Default usage stats service：编排层——装配 manager/chat 的 UsageStatsAggregator
 * （SQL 封装在 repo/chat/usage-stats，聚合规则在 manager），方法面沿
 * UsageStatsService 端口契约转发。
 *
 * @module service/chat/impl/usage-stats.service
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { UsageStatsAggregator } from "@/internal/domain/manager/chat/usage-stats.manager.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type {
    SessionUsageDetail,
    UsageStatsBucket,
    UsageStatsFilter,
    UsageStatsModelRow,
    UsageStatsRequestPage,
    UsageStatsRequestPageQuery,
    UsageStatsService,
    UsageStatsSummary,
} from "../port/usage-stats.port.js";

/** TDBC-backed 默认统计服务（变更点 4 / Step 8：编排 manager，业务规则在 UsageStatsAggregator）。 */
export class DefaultUsageStatsService implements UsageStatsService {
    private readonly aggregator: UsageStatsAggregator;

    constructor(conn: TdbcConnection) {
        this.aggregator = new UsageStatsAggregator(conn);
    }

    getSummary(filter: UsageStatsFilter): Promise<Result<UsageStatsSummary, AppError>> {
        return this.aggregator.getSummary(filter);
    }

    getDailyBuckets(filter: UsageStatsFilter): Promise<Result<UsageStatsBucket[], AppError>> {
        return this.aggregator.getDailyBuckets(filter);
    }

    getHourlyBuckets(dayLocalDate: string, filter: UsageStatsFilter): Promise<Result<UsageStatsBucket[], AppError>> {
        return this.aggregator.getHourlyBuckets(dayLocalDate, filter);
    }

    getModelBreakdown(filter: UsageStatsFilter): Promise<Result<UsageStatsModelRow[], AppError>> {
        return this.aggregator.getModelBreakdown(filter);
    }

    listRequestUsage(filter: UsageStatsFilter, page: UsageStatsRequestPageQuery): Promise<Result<UsageStatsRequestPage, AppError>> {
        return this.aggregator.listRequestUsage(filter, page);
    }

    listModels(): Promise<string[]> {
        return this.aggregator.listModels();
    }

    getSessionUsageDetail(sessionId: string): Promise<Result<SessionUsageDetail, AppError>> {
        return this.aggregator.getSessionUsageDetail(sessionId);
    }
}
