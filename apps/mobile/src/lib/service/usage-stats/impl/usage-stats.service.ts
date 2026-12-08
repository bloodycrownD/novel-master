/**
 * 数据统计域服务实现：统计聚合没有手机侧逻辑，`service` 成员是核心 UsageStatsService
 * 的手机端窄接口的闭包薄委托（同参转发，返回值与错误通道不变）。方法面与随迁类型见
 * `../port/usage-stats.port.ts`。
 */
import type {UsageStatsDomainService, UsageStatsServiceDeps} from '../port/usage-stats.port';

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
