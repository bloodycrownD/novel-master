import type {AppError, Result} from '@novel-master/core/common';
import type {VfsEntryMeta} from '@novel-master/core/model/vfs';

/** 探测所需的最小 VFS 面（VfsService.ls 的结构子集，测试可直传 stub）。 */
export type ChatLinkProbeVfs = {
    ls(dir: string): Promise<Result<VfsEntryMeta[], AppError>>;
};
