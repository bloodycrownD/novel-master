/**
 * compactionConditionsRepository 仓储的契约（同层依赖整改：Repo 行落真仓储类，行名
 * 不变）。面 = core CompactionConditionsService 的全镜像（条件存取 + OR 触发器
 * 评估 + hide 起始深度读口）。仓储逐成员一行转调。
 * 实现见 `../impl/compaction-conditions.repository.ts`。
 */
import type {CompactionConditionsService} from '@novel-master/core/service/compaction-conditions';

export type CompactionConditionsRepositoryPort = CompactionConditionsService;
