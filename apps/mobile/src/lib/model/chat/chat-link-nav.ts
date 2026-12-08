import type {AppError, Result} from '@novel-master/core/common';
import type {VfsListEntry} from '@novel-master/core/model/vfs';

/** 探测所需的最小 VFS 面（VfsService.list 的结构子集，测试可直传 stub）。 */
export type ChatLinkProbeVfs = {
    list(dir: string): Promise<Result<readonly VfsListEntry[], AppError>>;
};
