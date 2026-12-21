/**
 * 文件历史在手机端的服务：实现核心包的文件历史服务端口，方法逐个薄转发给核心包的 `fileHistoryService` 行。
 *
 * @module api/vfs/file-history.service
 */
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import type {AppError, Result} from '@novel-master/core/common';
import type {FileHistoryEntry} from '@novel-master/core/model/vfs';
import type {VfsFileHistoryService} from '@novel-master/core/service/vfs';

export class FileHistoryService implements VfsFileHistoryService {
    private get fileHistoryCoreService(): CoreRows['fileHistoryService'] {
        return CoreServices.get('fileHistoryService');
    }

    listHistory(path: string): Promise<Result<readonly FileHistoryEntry[], AppError>> {
        return this.fileHistoryCoreService.listHistory(path);
    }

    restoreToVersion(path: string, version: number): Promise<Result<{restoredVersion: number}, AppError>> {
        return this.fileHistoryCoreService.restoreToVersion(path, version);
    }
}
