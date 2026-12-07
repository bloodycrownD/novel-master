/**
 * Usage stats repository port：`usage_record` 统计读口的 SQL 封装契约。
 *
 * 方法与 `usage_stats.mapper.xml` 的语句 id 同名（mapper 约定）；聚合规则
 * （区间换算 / 桶稠密化 / 模型归并 / 缓存读写）不在这层，见 manager/chat 的
 * UsageStatsAggregator。
 *
 * @module domain/repo/chat/usage-stats/usage-stats.port
 */

import type { Row } from "@/internal/infra/tdbc/types.js";

/** 聚合谓词参数（fromMs/toMs 为 null 表示不加时间谓词 = 全历史）。 */
export type UsageStatsAggregateParams = {
    readonly fromMs: number | null;
    readonly toMs: number | null;
    readonly model: string | null | undefined;
    readonly providerId: string | null | undefined;
} & Record<string, unknown>;

/** 请求流水查询参数（total 与行集同用这组谓词）。 */
export type UsageStatsRequestPageParams = UsageStatsAggregateParams & {
    readonly offset: number;
    readonly limit: number;
};

/** usage_record 统计仓储（变更点 4：全 core 唯一直连 SQL 的服务改走仓储）。 */
export interface UsageStatsRepository {
    /** 单区间聚合（无 GROUP BY，聚合恒返回一行；空结果归零值行）。 */
    aggregate(params: UsageStatsAggregateParams): Promise<Row>;

    /** 按本地日归桶的聚合行集（GROUP BY day_key，稠密化由 manager 做）。 */
    dailyBuckets(params: UsageStatsAggregateParams): Promise<Row[]>;

    /** 分服务商×模型的聚合行集（归并规则由 manager 做）。 */
    modelBreakdown(params: UsageStatsAggregateParams): Promise<Row[]>;

    /** 符合筛选的请求流水总条数。 */
    countRequestUsage(params: UsageStatsRequestPageParams): Promise<number>;

    /** 请求流水行集（时间倒序分页）。 */
    listRequestUsage(params: UsageStatsRequestPageParams): Promise<Row[]>;

    /** 当前已保存模型清单（`llm_saved_model.vendor_model_id` 去重）。 */
    listModels(): Promise<string[]>;

    /** 会话最近一次账本行（usage_record 按 created_at_ms 倒序取首行）。 */
    lastRequest(sessionId: string): Promise<Row | undefined>;

    /** 可见口径消息数（hidden 列判定，只剔 hidden 不筛角色）。 */
    visibleMessageCount(sessionId: string): Promise<number>;

    /** assistant 行 content 投影（只取 content_json 列，坏行交 manager 计 0）。 */
    listAssistantMessageContents(sessionId: string): Promise<Row[]>;
}
