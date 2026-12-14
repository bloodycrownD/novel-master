/**
 * fileHistoryRepository 仓储的契约（同层依赖整改：Repo 行落真仓储类，行名不变）：
 * core fileHistory 绑定面（VfsFileHistoryBound，conn 由核心行体绑定）的手机端
 * 镜像，仓储逐成员一行转调，界面层不触碰连接对象。实现见
 * `../impl/file-history.repository.ts`。
 */
import type {AppError, Result} from '@novel-master/core/common';
import type {FileHistoryEntry} from '@novel-master/core/model/vfs';

export interface FileHistoryRepositoryPort {
    /** 列文件历史：version 升序即时间序，相邻同内容已合并，删除墓碑参与序列。 */
    listHistory(path: string): Promise<Result<readonly FileHistoryEntry[], AppError>>;
    /** 还原到指定版本；墓碑版本 = 恢复已删除文件。返回还原产生的新 head 版本号。 */
    restoreToVersion(path: string, version: number): Promise<Result<{restoredVersion: number}, AppError>>;
}
