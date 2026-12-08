/**
 * 全部仓储的集合与工厂契约。使用方只认这里：经 `RepositoryFactory.create(...)` 或运行时注册表
 * `Repositories.get()` 拿到 `RepositorySet`，不 import 任何单个实现。
 */
import type {ProjectService, SessionService} from '@novel-master/core/service/chat';
import type {AppearancePrefPort} from './appearance-pref.port';
import type {DocumentIoPort} from './document-io.port';
import type {FileIoPort} from './file-io.port';
import type {ProjectPort} from './project.port';
import type {SessionPort} from './session.port';
import type {UiPrefPort} from './ui-pref.port';
import type {VfsIoPort} from './vfs-io.port';
import type {VfsPort} from './vfs.port';

export interface RepositorySet {
    readonly project: ProjectPort;
    readonly session: SessionPort;
    readonly vfs: VfsPort;
    readonly vfsIo: VfsIoPort;
    readonly documentIo: DocumentIoPort;
    readonly fileIo: FileIoPort;
    readonly appearancePref: AppearancePrefPort;
    readonly uiPref: UiPrefPort;
}

/** 不依赖 runtime 的六个仓储（无状态函数包）。 */
export type StatelessRepositories = Pick<RepositorySet, 'vfs' | 'vfsIo' | 'documentIo' | 'fileIo' | 'appearancePref' | 'uiPref'>;

/** 构造带状态仓储（project / session）所需的 core 服务。 */
export type RepositoryDeps = {
    readonly projects: ProjectService;
    readonly sessions: SessionService;
};
