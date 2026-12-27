/**
 * Default usage stats service：编排层——装配 manager/chat 的 UsageStatsAggregator
 * （SQL 封装在 repo/usage-stats，聚合规则在 manager），方法面沿
 * UsageStatsService 端口契约转发；会话维度详情不经聚合器，直接并发取
 * UsageRecordManager 与 SessionUsageManager 现算拼装（无缓存）。
 *
 * @module service/chat/impl/usage-stats.service
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import { TokenFeatureBuckets } from "@/api/common/token-estimate/token-feature-buckets.js";
import type { SessionUsageDetail } from "@/internal/domain/model/chat/usage-stats.js";
import type {
    UsageStatsBucket,
    UsageStatsFilter,
    UsageStatsModelRow,
    UsageStatsQueryData,
    UsageStatsQueryParams,
    UsageStatsRequestPage,
    UsageStatsRequestPageQuery,
    UsageStatsService,
    UsageStatsSummary,
} from "../port/usage-stats.port.js";

/** TDBC-backed 默认统计服务（编排 manager，业务规则在 UsageStatsAggregator）。 */
export class DefaultUsageStatsService implements UsageStatsService {
    private get aggregator() { return CoreContainer.get("usageStatsAggregator"); }
    private get usageRecordManager() { return CoreContainer.get("usageRecordManager"); }
    private get sessionUsageManager() { return CoreContainer.get("sessionUsageManager"); }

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

    /** 会话维度详情：最近请求（账本）与会话累计（可见数/工具数/占用）并发直算；会话行已物理删除时账本照读、内容侧读数归零、占用按空视图落估算档（SessionUsageDetail 空会话契约）。 */
    async getSessionUsageDetail(sessionId: string): Promise<Result<SessionUsageDetail, AppError>> {
        if (typeof sessionId === "string" && sessionId.length !== 0) {
            const [lastResult, summaryResult] = await Promise.all([this.usageRecordManager.lastRequest(sessionId), this.sessionUsageManager.sessionSummary(sessionId)]);
            if (!lastResult.ok) {
                return Result.err(lastResult.error);
            }
            if (summaryResult.ok) {
                return Result.ok({ last: lastResult.value, ...summaryResult.value });
            }
            if (!AppErrorOps.is(summaryResult.error, "CHAT_NOT_FOUND")) {
                return Result.err(summaryResult.error);
            }
            const usage = await this.sessionUsageManager.contextUsage(sessionId, null, TokenFeatureBuckets.requestView({ system: "", history: [] }));
            if (!usage.ok) {
                return Result.err(usage.error);
            }
            return Result.ok({ last: lastResult.value, visibleMessageCount: 0, toolUseCount: 0, contextUsage: usage.value });
        }
        return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { descriptor: { key: "error.usage.session_id_required", params: { value: String(sessionId) } } }));
    }

    /** 五 kind 统计查询编排（desktop usage-stats handler 下沉）：转调聚合器。 */
    queryStats(params: UsageStatsQueryParams): Promise<Outcome<UsageStatsQueryData>> {
        return this.aggregator.queryStats(params);
    }

    /** 取消在途统计查询（kind `stats`）：转调聚合器登记表。 */
    cancelStats(runId: string): void {
        this.aggregator.cancelStats(runId);
    }
}
