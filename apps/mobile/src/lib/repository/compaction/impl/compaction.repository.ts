/**
 * compactionRepository 仓储实现（同层依赖整改：原「runtime compactionRun 条目直通」
 * 落成真仓储类，行名不变）：core CompactionRunService 实例经取值属性现取（核心
 * 行 compactionRun，与原条目取件链同源——条目即核心行实例），逐成员一行转调，
 * 仓储不持单例。
 *
 * @module lib/repository/compaction/impl/compaction.repository
 */
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import type {CompactionRunService} from '@novel-master/core/service/compaction-conditions';
import type {CompactionRepositoryPort} from '../port/compaction.port';

/** compactionRepository 行的仓储类：依赖经取值属性现取（核心行 compactionRun）。 */
export class CompactionRepository implements CompactionRepository {
    /** core 压缩执行服务（核心行 compactionRun）。 */
    private get CompactionRunCoreService(): CoreRows['manualCompactionRunService'] {
        return CoreServices.get('manualCompactionRunService');
    }

    /** 压缩执行（runCompaction 单参 options）。（契约类型不进公开出口，签名经索引透传。） */
    runCompaction(...args: Parameters<CompactionRunService['runCompaction']>): ReturnType<CompactionRunService['runCompaction']> {
        return this.CompactionRunCoreService.runCompaction(...args);
    }

    /** 手动压缩编排（R21：ABORT_KEY.compaction 登记、两道检查点、读深度、trigger:'manual'，Outcome 四态收口）。（契约类型经索引透传。） */
    runManualCompaction(...args: Parameters<CompactionRunService['runManualCompaction']>): ReturnType<CompactionRunService['runManualCompaction']> {
        return this.CompactionRunCoreService.runManualCompaction(...args);
    }

    /** 取消在途手动压缩（对未登记 sessionId 静默 no-op）。（契约类型经索引透传。） */
    cancelManualCompaction(...args: Parameters<CompactionRunService['cancelManualCompaction']>): ReturnType<CompactionRunService['cancelManualCompaction']> {
        return this.CompactionRunCoreService.cancelManualCompaction(...args);
    }
}
