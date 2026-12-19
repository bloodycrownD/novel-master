/**
 * 文件树元信息在手机端的服务：直接实现核心包的元信息服务端口，薄转发给核心包的元信息服务。
 *
 * @module api/vfs/vfs-meta.service
 */
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import type {AppError, Result} from '@novel-master/core/common';
import type {VfsEntryRule} from '@novel-master/core/model/vfs';
import type {VfsMetaService as CoreVfsMetaPort} from '@novel-master/core/service/vfs';

export class VfsMetaService implements CoreVfsMetaPort {
    private get vfsMetaCoreService(): CoreRows['vfsMetaService'] {
        return CoreServices.get('vfsMetaService');
    }

    update(path: string, rule: VfsEntryRule): Promise<Result<void, AppError>> {
        return this.vfsMetaCoreService.update(path, rule);
    }
}
