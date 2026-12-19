/**
 * promptUsageRepository 仓储实现（同层依赖整改：原「core promptUsage 行直通」落成真
 * 仓储类，行名不变）：core PromptUsageService 实例经取值属性现取（核心行
 * promptUsage，同代单份语义由核心行缓存承载），逐成员一行转调，仓储不持单例。
 * token 用量计数契约与驱动注册走 `@novel-master/core/driver/nmtp`，仓储不碰。
 *
 * @module lib/repository/prompt-usage/impl/prompt-usage.repository
 */
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import type {PromptUsageService} from '@novel-master/core/service/tokenizer';
import type {PromptUsageRepositoryPort} from '../port/prompt-usage.port';

/** promptUsageRepository 行的仓储类：依赖经取值属性现取（核心行 promptUsage）。 */
export class PromptUsageRepository implements PromptUsageRepository {
    /** core token 用量读口服务（核心行 promptUsage）。 */
    private get promptUsageCoreService(): CoreRows['promptUsageService'] {
        return CoreServices.get('promptUsageService');
    }

    /** 用量读口（Outcome 通道与 shouldBail 弃权点不动）。（契约类型不进公开出口，签名经索引透传。） */
    resolve(...args: Parameters<PromptUsageService['resolve']>): ReturnType<PromptUsageService['resolve']> {
        return this.promptUsageCoreService.resolve(...args);
    }

    /** 精确计数编排（取消哨兵原样上抛）。（契约类型经索引透传。） */
    countPromptLlmInput(...args: Parameters<PromptUsageService['countPromptLlmInput']>): ReturnType<PromptUsageService['countPromptLlmInput']> {
        return this.promptUsageCoreService.countPromptLlmInput(...args);
    }

    /** 近似计数编排。（契约类型经索引透传。） */
    countApproximate(...args: Parameters<PromptUsageService['countApproximate']>): ReturnType<PromptUsageService['countApproximate']> {
        return this.promptUsageCoreService.countApproximate(...args);
    }

    /** 整段文本真分词计数（失败 1:1 兜底语义不变）。（契约类型经索引透传。） */
    countText(...args: Parameters<PromptUsageService['countText']>): ReturnType<PromptUsageService['countText']> {
        return this.promptUsageCoreService.countText(...args);
    }

    /** 串行 prompt 包装成 system 消息。（契约类型经索引透传。） */
    wrapSerializedPromptAsSystemMessage(...args: Parameters<PromptUsageService['wrapSerializedPromptAsSystemMessage']>): ReturnType<PromptUsageService['wrapSerializedPromptAsSystemMessage']> {
        return this.promptUsageCoreService.wrapSerializedPromptAsSystemMessage(...args);
    }

    /** 整串序列化（token 计数 parity 契约不变）。（契约类型经索引透传。） */
    serializeInput(...args: Parameters<PromptUsageService['serializeInput']>): ReturnType<PromptUsageService['serializeInput']> {
        return this.promptUsageCoreService.serializeInput(...args);
    }

    /** 会话 token 读口（R15；弃权沿 null——裁决 A）。（契约类型经索引透传。） */
    estimateSession(...args: Parameters<PromptUsageService['estimateSession']>): ReturnType<PromptUsageService['estimateSession']> {
        return this.promptUsageCoreService.estimateSession(...args);
    }

    /** 会话兜底读口（消息级近似序列化 + heuristic + 模型探测；弃权沿 null）。（契约类型经索引透传。） */
    estimateSessionFallback(...args: Parameters<PromptUsageService['estimateSessionFallback']>): ReturnType<PromptUsageService['estimateSessionFallback']> {
        return this.promptUsageCoreService.estimateSessionFallback(...args);
    }

    /** 整段文本兜底计数。（契约类型经索引透传。） */
    estimateText(...args: Parameters<PromptUsageService['estimateText']>): ReturnType<PromptUsageService['estimateText']> {
        return this.promptUsageCoreService.estimateText(...args);
    }

    /** 取消某会话在途的精确计数（注册中心能力槽下发，desktop 缺省 no-op）。（契约类型经索引透传。） */
    cancelSessionCounts(...args: Parameters<PromptUsageService['cancelSessionCounts']>): ReturnType<PromptUsageService['cancelSessionCounts']> {
        return this.promptUsageCoreService.cancelSessionCounts(...args);
    }
}
