/**
 * 数据统计域服务实现：统计聚合没有手机侧逻辑，`service` 成员是核心 UsageStatsService
 * 的手机端窄接口的逐方法薄委托（同参转发，返回值与错误通道不变）。方法面与随迁类型见
 * `../port/usage-stats.port.ts`。
 */
import {Services} from '@/lib/service/registry';
import type {UsageStatsServiceHandle, UsageStatsDomainService} from '../port/usage-stats.port';

// nm-style: keep-public — 域服务是页面的唯一出口，registry 是唯一调用方，内联会把核心服务的窄化装配搬进工厂；
// service 成员六方法是裁决①「服务逐方法转调核心」的契约面（usage-stats.port 的 UsageStatsServiceHandle），薄转调即形态本身
export class DefaultUsageStatsService implements UsageStatsDomainService {
    // 核心用量统计服务（撞名改名的条目 coreUsageStats）：取值属性，service 成员六口调用时才查登记表。
    private get coreUsageStats() {
        return Services.get('coreUsageStats');
    }

    readonly service: UsageStatsServiceHandle = {
        getSummary: filter => this.coreUsageStats.getSummary(filter),
        getDailyBuckets: filter => this.coreUsageStats.getDailyBuckets(filter),
        getHourlyBuckets: (dayLocalDate, filter) => this.coreUsageStats.getHourlyBuckets(dayLocalDate, filter),
        getModelBreakdown: filter => this.coreUsageStats.getModelBreakdown(filter),
        listRequestUsage: (filter, page) => this.coreUsageStats.listRequestUsage(filter, page),
        getSessionUsageDetail: sessionId => this.coreUsageStats.getSessionUsageDetail(sessionId),
    };
}
