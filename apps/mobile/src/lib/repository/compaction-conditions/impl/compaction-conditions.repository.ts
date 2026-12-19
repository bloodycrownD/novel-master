/**
 * compactionConditionsRepository 仓储实现（同层依赖整改：原「runtime compactionConditions
 * 条目直通」落成真仓储类，行名不变）：core CompactionConditionsService 实例经取值
 * 属性现取（核心行 compactionConditions，与原条目取件链同源——条目即核心行实例），
 * 逐成员一行转调，仓储不持单例。
 *
 * @module lib/repository/compaction-conditions/impl/compaction-conditions.repository
 */
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import type {CompactionConditionsService} from '@novel-master/core/service/compaction-conditions';
import type {CompactionConditionsRepositoryPort} from '../port/compaction-conditions.port';

/** compactionConditionsRepository 行的仓储类：依赖经取值属性现取（核心行 compactionConditions）。 */
export class CompactionConditionsRepository implements CompactionConditionsRepository {
    /** core 压缩条件服务（核心行 compactionConditions）。 */
    private get compactionConditionsCoreService(): CoreRows['compactionConditionsService'] {
        return CoreServices.get('compactionConditionsService');
    }

    /** 读条件（读失败与 schema 违约走 Result.err，KKV_NOT_FOUND 归一为 null）。（契约类型经索引透传。） */
    getConditions(...args: Parameters<CompactionConditionsService['getConditions']>): ReturnType<CompactionConditionsService['getConditions']> {
        return this.compactionConditionsCoreService.getConditions(...args);
    }

    /** 写条件（schema 违约在写入口仍 throw）。（契约类型经索引透传。） */
    setConditions(...args: Parameters<CompactionConditionsService['setConditions']>): ReturnType<CompactionConditionsService['setConditions']> {
        return this.compactionConditionsCoreService.setConditions(...args);
    }

    /** 评估持久化的压缩条件（OR 触发器），命中时由调用方直调 runCompaction。（契约类型经索引透传。） */
    shouldRequestCompaction(...args: Parameters<CompactionConditionsService['shouldRequestCompaction']>): ReturnType<CompactionConditionsService['shouldRequestCompaction']> {
        return this.compactionConditionsCoreService.shouldRequestCompaction(...args);
    }

    /** 当前持久化配置的 hide-message 起始深度（未配置回落 DEFAULT_HIDE_START_DEPTH）。（契约类型经索引透传。） */
    getHideStartDepth(...args: Parameters<CompactionConditionsService['getHideStartDepth']>): ReturnType<CompactionConditionsService['getHideStartDepth']> {
        return this.compactionConditionsCoreService.getHideStartDepth(...args);
    }
}
