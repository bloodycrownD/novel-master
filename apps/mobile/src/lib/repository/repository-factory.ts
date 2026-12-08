/**
 * 仓储工厂：唯一 import `impl/` 的地方。使用方经这里拿仓储，不认识具体实现文件。
 * 带状态的 project / session 由 core 服务构造；其余六个是无状态函数包，直接给出。
 */
import type {ProjectService, SessionService} from '@novel-master/core/service/chat';
import {AppearancePrefRepository} from './impl/appearance-pref.repository';
import {DocumentIo} from './impl/document-io.repository';
import {createProjectRepository} from './impl/project.repository';
import {createSessionRepository} from './impl/session.repository';
import {RnFileIo} from './impl/rn-file-io.repository';
import {UiPrefRepository} from './impl/ui-pref.repository';
import {VfsIoRepository} from './impl/vfs-io.repository';
import {VfsRepository} from './impl/vfs.repository';
import type {RepositoryDeps, RepositorySet, StatelessRepositories} from './port/repositories.port';

export namespace RepositoryFactory {
    /** 不依赖 runtime 的六个仓储。documentIo / fileIo 目前只被老目录经 impl 直用，随它们迁入后改经这里。 */
    export function stateless(): StatelessRepositories {
        return {
            vfs: VfsRepository,
            vfsIo: VfsIoRepository,
            // nm-style: keep-public — RepositorySet 契约成员：全量仓储必须给齐八个，调用方按接口取用
            documentIo: DocumentIo,
            // nm-style: keep-public — 同 documentIo：契约成员
            fileIo: RnFileIo,
            appearancePref: AppearancePrefRepository,
            uiPref: UiPrefRepository,
        };
    }

    /** 全量仓储：拿到 runtime 的装配方（应用启动）用这个。 */
    export function create(deps: RepositoryDeps): RepositorySet {
        return {
            project: project(deps.projects, deps.sessions),
            session: session(deps.sessions),
            ...stateless(),
        };
    }

    /** 只要项目仓储（service 工厂按需构造；会话服务只用到列目录两个口）。 */
    export function project(projects: ProjectService, sessions: Pick<SessionService, 'listByProject' | 'listByParentSession'>): RepositorySet['project'] {
        return createProjectRepository(projects, sessions);
    }

    /** 只要会话仓储（service 工厂按需构造）。 */
    // nm-style: keep-public — 工厂转手是有意为之：与 createSessionRepository 同形态是为了让调用方不 import impl，这是仓储工厂存在的目的
    export function session(sessions: SessionService): RepositorySet['session'] {
        return createSessionRepository(sessions);
    }
}
