/**
 * 数据统计域服务：统计聚合没有手机侧逻辑，core 的 UsageStatsService 以成员直接露出，不写转发函数。
 * 筛选选项要用的 providers / savedModelRepo 属于 providers 域，页面经 `Services.get().providers` 取。
 */
import type {UsageStatsService} from '@novel-master/core/chat';

export interface UsageStatsServiceDeps {
    readonly usageStats: UsageStatsService;
}

export interface UsageStatsDomainService {
    readonly service: UsageStatsService;
}

// nm-style: keep-public — 域服务是页面的唯一出口，ServiceFactory 是唯一调用方，内联会把域装配搬进工厂
// nm-style: keep-bare: 工厂+类型族
export function createUsageStatsService(deps: UsageStatsServiceDeps): UsageStatsDomainService {
    return {service: deps.usageStats};
}
