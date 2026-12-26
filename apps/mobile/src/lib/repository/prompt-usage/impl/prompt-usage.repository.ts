/**
 * promptUsageRepository 仓储实现（同层依赖整改：原「core promptUsage 行直通」落成真
 * 仓储类，行名不变）：core PromptUsageService 实例经取值属性现取（核心行
 * promptUsage，同代单份语义由核心行缓存承载），逐成员一行转调，仓储不持单例。
 * 分词器退役后核心读口只剩会话估算一口，仓储随之收窄。
 *
 * @module lib/repository/prompt-usage/impl/prompt-usage.repository
 */
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import type {PromptUsageService} from '@novel-master/core/service/tokenizer';


/** promptUsageRepository 行的仓储类：依赖经取值属性现取（核心行 promptUsage）。 */
export class PromptUsageRepository implements PromptUsageRepository {
    /** core token 用量读口服务（核心行 promptUsage）。 */
    private get promptUsageCoreService(): CoreRows['promptUsageService'] {
        return CoreServices.get('promptUsageService');
    }

    /** 会话 token 读口（服务商基线 + 权重增量 / 启发式整体估，两档来源）。（契约类型经索引透传。） */
    estimateSession(...args: Parameters<PromptUsageService['estimateSession']>): ReturnType<PromptUsageService['estimateSession']> {
        return this.promptUsageCoreService.estimateSession(...args);
    }
}
