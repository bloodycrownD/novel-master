/**
 * Token 用量统计能力契约（chat 域的对外端口；数据类型在 `domain/model/chat/usage-stats`）。
 *
 * 原 port.ts 拆分落位（core-api-internal 接口布局统一）。
 *
 * 实现由 `api/service/chat/impl` 提供；工具与编排侧依赖本端口，不依赖 service。
 *
 * @module api/service/chat/port/usage-stats.port
 */
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { SessionUsageDetail, UsageStatsBucket, UsageStatsFilter, UsageStatsModelRow, UsageStatsRequestPage, UsageStatsRequestPageQuery, UsageStatsQueryData, UsageStatsQueryParams, UsageStatsSummary } from "@/internal/domain/model/chat/usage-stats.js";

/**
 * Usage stats 端口契约本体（对外服务接口；数据类型在 domain/model/chat/usage-stats）。
 */

/** 数据类型统一自 model 转出（既有导入路径不变）。 */
export type { SessionUsageDetail, SessionUsageLastRequest, UsageStatsBucket, UsageStatsFilter, UsageStatsModelRow, UsageStatsRange, UsageStatsRequestPage, UsageStatsRequestPageQuery, UsageStatsRequestRow, UsageStatsSummary, UsageStatsQueryData, UsageStatsQueryKind, UsageStatsQueryParams } from "@/internal/domain/model/chat/usage-stats.js";

/**
 * Token 用量统计聚合服务。
 *
 * 聚合与流水读口的数据源是 usage_record（独立用量账本，按请求粒度，账本与
 * 内容分离——删除会话/消息/回滚截尾都不删账本行，统计数字因此不随内容消失）。
 */
export interface UsageStatsService {
    /** 范围内汇总（`filter.range` 缺省时为全历史）。 */
    getSummary(filter: UsageStatsFilter): Promise<Result<UsageStatsSummary, AppError>>;

    /**
   * 按本地时区天边界切桶，`fromDay` 到 `toDay` 逐日稠密产出（无数据日
   * 为零值桶）；`filter.range` 必填，否则以 `err` 返回 `CHAT_INVALID_ARGUMENT`。
   */
    getDailyBuckets(filter: UsageStatsFilter): Promise<Result<UsageStatsBucket[], AppError>>;

    /**
   * 指定本地日期（`YYYY-MM-DD`）的 24 个小时桶（只应用 `filter.model` 与 `filter.providerId`，
   * 时间范围由 `dayLocalDate` 本身界定；DST 日按实际构造出的桶边界为准）。
   */
    getHourlyBuckets(
        dayLocalDate: string,
        filter: UsageStatsFilter
    ): Promise<Result<UsageStatsBucket[], AppError>>;

    /**
   * 分模型汇总（非配置模型与未记录行归并为 `modelName` 为 null 的「其他」桶；
   * `filter.range` 缺省时为全历史）。
   */
    getModelBreakdown(filter: UsageStatsFilter): Promise<Result<UsageStatsModelRow[], AppError>>;

    /**
   * 请求流水分页：按时间倒序逐条列出范围（与模型筛选同口径）内的
   * LLM 请求记录，供「流水」页签展示；`filter.range` 缺省时为全历史。
   */
    listRequestUsage(
        filter: UsageStatsFilter,
        page: UsageStatsRequestPageQuery
    ): Promise<Result<UsageStatsRequestPage, AppError>>;

    /**
   * 可选模型列表：来自当前服务商配置的已保存模型（vendor_model_id 去重，
   * 与全局模型选择器同源），不从历史消息 distinct——历史已下线模型不出现；
   * 「其他」桶由 UI 侧补齐。
   */
    listModels(): Promise<Result<string[], AppError>>;

    /**
   * 会话维度用量详情（metric-detail-sheet 弹窗）：最近一条 usage 行 +
   * 可见消息数 + 工具调用数（会话 KKV 缓存优先，miss 现算回填）。会话
   * 累计输入/输出已移除（2026-09-29 拍板，含 hidden 的累计对用户无意义）。
   * 不进 `UsageStatsFilter`——filter 服务统计页时间轴语义，会话详情是
   * 独立读型（spec 拍板）。
   */
    getSessionUsageDetail(sessionId: string): Promise<Result<SessionUsageDetail, AppError>>;

    /**
   * 六 kind 统计查询编排（desktop usage-stats handler 下沉，§二取消定案）：
   * scope 创建、`ABORT_KEY.usageStats(runId)` 登记（`runId` 缺省只建 scope +
   * deadline、不登记）、range 区间校验（错误键与 detail 文案原样）与每 kind
   * 分支/检查点编排（分支入口 + 单条 SQL 完成后一组检查点）。取消/替换沿
   * `Outcome` 四态出，业务失败 `failed{error}`。
   */
    queryStats(params: UsageStatsQueryParams): Promise<Outcome<UsageStatsQueryData>>;

    /** 取消在途统计查询（kind `stats`）：对未登记 runId 静默 no-op（registry.abort，默认 user-stop）。 */
    cancelStats(runId: string): void;
}
