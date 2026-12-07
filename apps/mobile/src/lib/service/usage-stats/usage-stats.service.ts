/**
 * 数据统计域服务：统计聚合没有手机侧逻辑，`service` 成员是核心 UsageStatsService
 * 的手机端窄接口 UsageStatsServiceHandle——界面实际调用过的六口方法并集，闭包薄
 * 委托（同参转发，返回值与错误通道不变）。界面经注册表拿不到核心服务对象，也
 * 调不到窄接口之外的核心方法（core 的 `listModels` 界面零调用，不进窄接口）。
 * 筛选选项要用的 providers / savedModelRepo 属于 providers 域，页面经
 * `Services.get().providers` 取。
 */
import type {AppError, Result} from '@novel-master/core/errors';
import type {SessionUsageDetail, UsageStatsBucket, UsageStatsFilter, UsageStatsModelRow, UsageStatsRequestPage, UsageStatsRequestPageQuery, UsageStatsSummary, UsageStatsService} from '@novel-master/core/chat';

/**
 * 数据统计服务的手机端窄接口：统计页三页签（汇总 / 图表 / 流水、小时钻取）与
 * MetricDetailSheet 详情弹窗实际调用过的核心方法并集，逐调用点镜像。核心包完整
 * 服务值结构上可赋给本接口（窄接口是子集），但工厂产出的是只有六口的闭包对象，
 * 界面调不到核心包的其余方法。
 */
export interface UsageStatsServiceHandle {
    /** 范围内汇总（`filter.range` 缺省时为全历史）。 */
    getSummary(filter: UsageStatsFilter): Promise<Result<UsageStatsSummary, AppError>>;
    /** 按本地时区天边界切桶（无数据日为零值桶）；`filter.range` 必填。 */
    getDailyBuckets(filter: UsageStatsFilter): Promise<Result<UsageStatsBucket[], AppError>>;
    /** 指定本地日期（`YYYY-MM-DD`）的 24 个小时桶（只应用 model/providerId 筛选）。 */
    getHourlyBuckets(dayLocalDate: string, filter: UsageStatsFilter): Promise<Result<UsageStatsBucket[], AppError>>;
    /** 分模型汇总（非配置模型与未记录行归并为「其他」桶）。 */
    getModelBreakdown(filter: UsageStatsFilter): Promise<Result<UsageStatsModelRow[], AppError>>;
    /** 请求流水分页（按时间倒序逐条列出范围内的 LLM 请求记录）。 */
    listRequestUsage(filter: UsageStatsFilter, page: UsageStatsRequestPageQuery): Promise<Result<UsageStatsRequestPage, AppError>>;
    /** 会话维度用量详情（MetricDetailSheet 弹窗打开时自取）。 */
    getSessionUsageDetail(sessionId: string): Promise<Result<SessionUsageDetail, AppError>>;
}

export interface UsageStatsServiceDeps {
    readonly usageStats: UsageStatsService;
}

export interface UsageStatsDomainService {
    readonly service: UsageStatsServiceHandle;
}

// nm-style: keep-public — 域服务是页面的唯一出口，ServiceFactory 是唯一调用方，内联会把域装配搬进工厂
// nm-style: keep-bare: 工厂+类型族
export function createUsageStatsService(deps: UsageStatsServiceDeps): UsageStatsDomainService {
    const core = deps.usageStats;
    return {
        service: {
            getSummary: filter => core.getSummary(filter),
            getDailyBuckets: filter => core.getDailyBuckets(filter),
            getHourlyBuckets: (dayLocalDate, filter) => core.getHourlyBuckets(dayLocalDate, filter),
            getModelBreakdown: filter => core.getModelBreakdown(filter),
            listRequestUsage: (filter, page) => core.listRequestUsage(filter, page),
            getSessionUsageDetail: sessionId => core.getSessionUsageDetail(sessionId),
        },
    };
}
