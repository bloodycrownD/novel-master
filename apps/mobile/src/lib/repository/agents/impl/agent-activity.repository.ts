/**
 * agentActivityRepository 仓储实现（同层依赖整改【服务直接拿核心包】：原「服务经
 * agentActivity 直通行取核心服务」补真仓储类）：core AgentActivityService 实例
 * 经取值属性现取（核心常驻行 agentActivity——引用计数与订阅者集合跨 install
 * 换代保留），逐成员一行转调，仓储不持单例。
 *
 * @module lib/repository/agents/impl/agent-activity.repository
 */
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import type {AgentActivityRepositoryPort} from '../port/agent-activity.port';

/** agentActivityRepository 行的仓储类：依赖经取值属性现取（核心常驻行 agentActivity）。 */
export class AgentActivityRepository implements AgentActivityRepository {
    /** core Agent 运行活动计数服务（核心常驻行 agentActivity）。 */
    private get AgentActivityCoreService(): CoreRows['agentActivityService'] {
        return CoreServices.get('agentActivityService');
    }

    /** 是否正在运行。 */
    isActive(): boolean {
        return this.AgentActivityCoreService.isActive();
    }
}
