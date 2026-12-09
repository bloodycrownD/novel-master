/**
 * 仓储工厂：唯一 import `impl/` 的地方。使用方经这里拿仓储，不认识具体实现文件。
 * 带状态的 project / session 由 core 服务构造；vfs / vfsIo / appearancePref 收懒
 * deps 后同样依赖 runtime 条目（W4 收拢 / appearance fold），无 runtime 回退里读
 * 即断言；其余三个是无状态函数包，直接给出。
 */
import {AssertionError} from '@novel-master/core/common';
import type {ProjectService, SessionService} from '@novel-master/core/service/chat';
import {DocumentIo} from './impl/document-io.repository';
import {createProjectRepository} from './impl/project.repository';
import {createSessionRepository} from './impl/session.repository';
import {RnFileIo} from './impl/rn-file-io.repository';
import {UiPrefRepository} from './impl/ui-pref.repository';
import type {RepositoryDeps, RepositorySet, StatelessRepositories} from './port/repositories.port';

const NOT_PROVIDED = 'Repositories 未注入：project / session 仓储需要 runtime，请在应用启动时 Repositories.provide(RepositoryFactory.create(...))';

export const RepositoryFactory = {
    /** 不依赖 runtime 的三个仓储（vfs / vfsIo / appearancePref 已收懒 deps，消费方全部切登记行，回退成员只作形状占位）。documentIo / fileIo 目前只被老目录经 impl 直用，随它们迁入后改经这里。 */
    stateless(): StatelessRepositories {
        return {
            get vfs(): RepositorySet['vfs'] {
                // nm-throw: keep — 不变量破坏（无 runtime 环境取依赖型仓储），同 project/session 的 NOT_PROVIDED 口径；消费方已全部切登记表 vfsRepo 行，此路径不可达
                throw new AssertionError(NOT_PROVIDED);
            },
            get vfsIo(): RepositorySet['vfsIo'] {
                // nm-throw: keep — 同 vfs（消费方已全部切登记表 vfsIoRepo 行，此路径不可达）
                throw new AssertionError(NOT_PROVIDED);
            },
            // nm-style: keep-public — RepositorySet 契约成员：全量仓储必须给齐八个，调用方按接口取用
            documentIo: DocumentIo,
            // nm-style: keep-public — 同 documentIo：契约成员
            fileIo: RnFileIo,
            get appearancePref(): RepositorySet['appearancePref'] {
                // nm-throw: keep — 同 vfs（appearance fold 后依赖 uiPref 行实例，无 runtime 形态不存在；消费方已全部切登记表 appearancePref 行，此路径不可达）
                throw new AssertionError(NOT_PROVIDED);
            },
            uiPref: UiPrefRepository,
        };
    },

    /** 全量仓储：拿到 runtime 的装配方（应用启动）用这个。 */
    create(deps: RepositoryDeps): RepositorySet {
        return {
            project: RepositoryFactory.project(deps.projects, deps.sessions),
            session: RepositoryFactory.session(deps.sessions),
            ...RepositoryFactory.stateless(),
        };
    },

    /** 只要项目仓储（service 工厂按需构造；会话服务只用到列目录两个口）。 */
    project(projects: ProjectService, sessions: Pick<SessionService, 'listByProject' | 'listByParentSession'>): RepositorySet['project'] {
        return createProjectRepository(projects, sessions);
    },

    /** 只要会话仓储（service 工厂按需构造）。 */
    // nm-style: keep-public — 工厂转手是有意为之：与 createSessionRepository 同形态是为了让调用方不 import impl，这是仓储工厂存在的目的
    session(sessions: SessionService): RepositorySet['session'] {
        return createSessionRepository(sessions);
    },
} as const;
