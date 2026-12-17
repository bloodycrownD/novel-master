/**
 * fileHistoryRepository 仓储实现：core 文件历史视图实例经取值属性现取（核心行
 * fileHistoryView），逐成员一行转调，仓储不持连接。
 *
 * @module lib/repository/file-history/impl/file-history.repository
 */
import type {AppError, Result} from '@novel-master/core/common';
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import type {FileHistoryEntry} from '@novel-master/core/model/vfs';
import type {FileHistoryRepositoryPort} from '../port/file-history.port';

/** fileHistoryRepository 行的仓储类：依赖经取值属性现取（核心行 fileHistoryView）。 */
export class FileHistoryRepository implements FileHistoryRepository {
    /** core 文件历史视图（核心行 fileHistoryView）。 */
    private get FileHistoryViewCoreService(): CoreRows['fileHistoryView'] {
        return CoreServices.get('fileHistoryView');
    }

    /** 列文件历史：version 升序即时间序，相邻同内容已合并，删除墓碑参与序列。 */
    async listHistory(path: string): Promise<Result<readonly FileHistoryEntry[], AppError>> {
        return this.FileHistoryViewCoreService.listHistory(path);
    }

    /** 还原到指定版本；墓碑版本 = 恢复已删除文件。返回还原产生的新 head 版本号。 */
    async restoreToVersion(path: string, version: number): Promise<Result<{restoredVersion: number}, AppError>> {
        return this.FileHistoryViewCoreService.restoreToVersion(path, version);
    }
}
