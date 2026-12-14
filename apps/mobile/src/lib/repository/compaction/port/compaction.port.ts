/**
 * compactionRepository 仓储的契约（同层依赖整改：Repo 行落真仓储类，行名不变）。
 * 面 = core CompactionRunService 的全镜像（自动/手动压缩执行，R21 手动压缩编排
 * 与取消住核心管理器；hide → 缓存失效 → 清域顺序不变量不动）。仓储逐成员一行
 * 转调。实现见 `../impl/compaction.repository.ts`。
 */
import type {CompactionRunService} from '@novel-master/core/service/compaction-conditions';

export type CompactionRepositoryPort = CompactionRunService;
