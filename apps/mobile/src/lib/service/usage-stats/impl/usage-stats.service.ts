/**
 * 数据统计域服务实现：统计聚合没有手机侧逻辑，`service` 成员是核心 UsageStatsService
 * 的手机端窄接口的逐方法薄委托（同参转发，返回值与错误通道不变）。方法面与随迁类型见
 * `../port/usage-stats.port.ts`。
 */
import type {UsageStatsServiceHandle, UsageStatsDomainService, UsageStatsServiceDeps} from '../port/usage-stats.port';

// nm-style: keep-public — 域服务是页面的唯一出口，registry 是唯一调用方，内联会把核心服务的窄化装配搬进工厂；
// service 成员六方法是裁决①「服务逐方法转调核心」的契约面（usage-stats.port 的 UsageStatsServiceHandle），薄转调即形态本身
export class DefaultUsageStatsService implements UsageStatsDomainService {
    readonly service: UsageStatsServiceHandle;

    constructor(deps: UsageStatsServiceDeps) {
        this.service = {
            getSummary: filter => deps.coreUsageStats.getSummary(filter),
            getDailyBuckets: filter => deps.coreUsageStats.getDailyBuckets(filter),
            getHourlyBuckets: (dayLocalDate, filter) => deps.coreUsageStats.getHourlyBuckets(dayLocalDate, filter),
            getModelBreakdown: filter => deps.coreUsageStats.getModelBreakdown(filter),
            listRequestUsage: (filter, page) => deps.coreUsageStats.listRequestUsage(filter, page),
            getSessionUsageDetail: sessionId => deps.coreUsageStats.getSessionUsageDetail(sessionId),
        };
    }
}
