/**
 * T-S2 复制防重入（service 层）；T-D1 删除流程：标记 → 清内存（含子会话）→ 删图标 → 后台清理。
 * core 服务用 mock；会话级缓存（SessionViewCache / ChatTranscriptScrollCache）用真实实现。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';
import {AppError} from '@novel-master/core/errors';
import {SessionViewCache} from '@/services/chat-session-view-cache';
import {ChatTranscriptScrollCache} from '@/services/chat-transcript-scroll-cache';
import {CHAT_TRANSCRIPT_SCROLL_SCHEMA_VERSION} from '@/components/chat/ChatTranscriptBridge';

jest.mock('@/lib/manager/project-icon.manager', () => ({
    ProjectIconManager: {
        setMaterial: jest.fn(async () => ({ok: true, value: undefined})),
        setImage: jest.fn(async () => ({ok: true, value: {status: 'saved', path: '/icons/p1.jpg'}})),
        remove: jest.fn(async () => ({ok: true, value: undefined})),
    },
}));

jest.mock('@/lib/repository/project-icon.repository', () => ({
    ProjectIconRepository: {
        remove: jest.fn(async () => ({ok: true, value: undefined})),
        choiceOf: jest.fn(async () => ({ok: true, value: null})),
    },
}));

const busyError = new AppError('PROJECT_BUSY');

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(res => {
        resolve = res;
    });
    return {promise, resolve};
}

const {
    createProjectsService,
} = require('@/features/projects/service/projects.service');
const {
    ProjectIconRepository,
} = require('@/lib/repository/project-icon.repository');

function makeDeps(): Deps {
    return {
        projects: {
            list: jest.fn(async () => []),
            get: jest.fn(),
            create: jest.fn(),
            rename: jest.fn(),
            delete: jest.fn(async () => ({ok: true, value: undefined})),
            purgeDeleted: jest.fn(async () => ({ok: true, value: 0})),
            copy: jest.fn(async () => ({
                ok: true,
                value: {id: 'copy', name: 'P (copy)'},
            })),
        },
        sessions: {
            // 复刻 core：listByProject 只返回顶层会话，子会话要经 listByParentSession 展开。
            listByProject: jest.fn(async (projectId: string) => ({
                ok: true,
                value:
                    projectId === 'p1'
                        ? [{id: 'p1s1'}, {id: 'p1s2'}]
                        : [{id: 'p2s1'}],
            })),
            listByParentSession: jest.fn(async (parentSessionId: string) => ({
                ok: true,
                value: parentSessionId === 'p1s1' ? [{id: 'p1s1c1'}] : [],
            })),
        },
        forgetSession: jest.fn(),
        appUi: {get: jest.fn(), set: jest.fn(), listKeys: jest.fn(async () => [])},
    } as Deps;
}

type Deps = {
    projects: Record<
        | 'list'
        | 'get'
        | 'create'
        | 'rename'
        | 'delete'
        | 'purgeDeleted'
        | 'copy',
        jest.Mock
    >;
    sessions: Record<'listByProject' | 'listByParentSession', jest.Mock>;
    forgetSession: jest.Mock;
    appUi: {get: jest.Mock; set: jest.Mock; listKeys: jest.Mock};
};

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

/** 等后台的清内存 / 清理跑完；超时抛错而不是让断言读到半截状态。 */
async function waitFor(predicate: () => boolean): Promise<void> {
    for (let i = 0; i < 200 && !predicate(); i++) {
        await flush();
    }
    if (!predicate()) {
        throw new Error('waitFor 超时');
    }
}

beforeEach(() => {
    jest.clearAllMocks();
    SessionViewCache.clearAll();
    ChatTranscriptScrollCache.clearAll();
});

describe('ProjectsService copy（T-S2）', () => {
    it('复制未完成时再次触发被忽略：core.copy 只调一次', async () => {
        const deps = makeDeps();
        const pending = deferred<{ok: boolean; value: {id: string}}>();
        deps.projects.copy.mockImplementation(() => pending.promise);
        const service = createProjectsService(deps);

        const first = service.copy('p1');
        expect(service.copyingProjectIds().has('p1')).toBe(true);
        const second = await service.copy('p1');
        expect(second).toEqual({ok: true, value: 'ignored'});
        expect(deps.projects.copy).toHaveBeenCalledTimes(1);

        pending.resolve({ok: true, value: {id: 'copy'}});
        expect(await first).toEqual({ok: true, value: 'copied'});
        expect(service.copyingProjectIds().has('p1')).toBe(false);
        // 锁已释放：下一次复制照常发出。
        await service.copy('p1');
        expect(deps.projects.copy).toHaveBeenCalledTimes(2);
    });

    it('复制成功返回 copied', async () => {
        const deps = makeDeps();
        const service = createProjectsService(deps);
        expect(await service.copy('p1')).toEqual({ok: true, value: 'copied'});
        expect(deps.projects.copy).toHaveBeenCalledTimes(1);
    });

    it('core.copy 失败：错误原样带回，锁释放', async () => {
        const deps = makeDeps();
        deps.projects.copy.mockImplementation(async () => ({
            ok: false as const,
            error: new AppError('CHAT_NOT_FOUND'),
        }));
        const service = createProjectsService(deps);
        const copied = await service.copy('p1');
        expect(copied.ok).toBe(false);
        expect(service.copyingProjectIds().has('p1')).toBe(false);
    });
});

describe('ProjectsService deleteMany（T-D1）', () => {
    it('成功：一次标记整批 → 遗忘全部会话（含子会话）→ 清缓存 → 删图标 → 触发一次后台清理', async () => {
        const deps = makeDeps();
        const pending = deferred<{ok: boolean; value: undefined}>();
        deps.projects.delete.mockImplementation(() => pending.promise);
        // 展开子会话的那一步卡住：模拟大项目清内存很慢，界面不该等它。
        const gate = deferred<void>();
        const listChildren = deps.sessions.listByParentSession as unknown as {
            mockImplementation: (
                fn: (
                    parentSessionId: string,
                ) => Promise<{ok: boolean; value: {id: string}[]}>,
            ) => void;
        };
        listChildren.mockImplementation(async (parentSessionId: string) => {
            await gate.promise;
            return {
                ok: true,
                value: parentSessionId === 'p1s1' ? [{id: 'p1s1c1'}] : [],
            };
        });
        const service = createProjectsService(deps);
        SessionViewCache.set(SessionViewCache.key('p1', 'p1s1'), {
            messages: [],
            hasMoreMessages: false,
        });
        ChatTranscriptScrollCache.set(
            ChatTranscriptScrollCache.key('p1', 'p1s1'),
            {
                schemaVersion: CHAT_TRANSCRIPT_SCROLL_SCHEMA_VERSION,
                offsetY: 3,
                nearBottom: true,
            },
        );
        SessionViewCache.set(SessionViewCache.key('p2', 'p2s1'), {
            messages: [],
            hasMoreMessages: false,
        });

        const flow = service.deleteMany(['p1', 'p2']);
        // 标记完成前：一个会话都不能遗忘（项目还活着）。
        expect(deps.projects.delete).toHaveBeenCalledTimes(1);
        expect(deps.projects.delete.mock.calls[0][0]).toEqual(['p1', 'p2']);
        expect(deps.forgetSession).not.toHaveBeenCalled();
        expect(ProjectIconRepository.remove).not.toHaveBeenCalled();

        pending.resolve({ok: true, value: undefined});
        expect(await flow).toEqual({kind: 'deleted'});
        // 标记一完成 deleteMany 就返回：清内存还没跑完（一个会话都没遗忘、图标没删、purge 没触发）。
        expect(deps.forgetSession).not.toHaveBeenCalled();
        expect(ProjectIconRepository.remove).not.toHaveBeenCalled();
        expect(deps.projects.purgeDeleted).not.toHaveBeenCalled();

        gate.resolve();
        await waitFor(() => deps.projects.purgeDeleted.mock.calls.length === 1);

        expect(
            deps.forgetSession.mock.calls
                .map((call: unknown[]) => call[0])
                .sort(),
        ).toEqual(['p1s1', 'p1s1c1', 'p1s2', 'p2s1']);
        expect(
            SessionViewCache.get(SessionViewCache.key('p1', 'p1s1')),
        ).toBeUndefined();
        expect(
            ChatTranscriptScrollCache.get(
                ChatTranscriptScrollCache.key('p1', 'p1s1'),
            ),
        ).toBeUndefined();
        expect(
            SessionViewCache.get(SessionViewCache.key('p2', 'p2s1')),
        ).toBeUndefined();
        expect(
            ProjectIconRepository.remove.mock.calls
                .map((call: unknown[]) => call[1])
                .sort(),
        ).toEqual(['p1', 'p2']);
        expect(deps.projects.purgeDeleted).toHaveBeenCalledTimes(1);
    });

    it('忙碌：返回 busy，界面状态一个都不动（不遗忘、不清缓存、不删图标、不触发清理）', async () => {
        const deps = makeDeps();
        deps.projects.delete.mockImplementation(async () => ({
            ok: false as const,
            error: busyError,
        }));
        const service = createProjectsService(deps);
        SessionViewCache.set(SessionViewCache.key('p1', 'p1s1'), {
            messages: [],
            hasMoreMessages: false,
        });
        ChatTranscriptScrollCache.set(
            ChatTranscriptScrollCache.key('p1', 'p1s1'),
            {
                schemaVersion: CHAT_TRANSCRIPT_SCROLL_SCHEMA_VERSION,
                offsetY: 3,
                nearBottom: true,
            },
        );

        expect(await service.deleteMany(['p1'])).toEqual({kind: 'busy'});

        expect(deps.forgetSession).not.toHaveBeenCalled();
        expect(
            SessionViewCache.get(SessionViewCache.key('p1', 'p1s1')),
        ).toBeDefined();
        expect(
            ChatTranscriptScrollCache.get(
                ChatTranscriptScrollCache.key('p1', 'p1s1'),
            ),
        ).toBeDefined();
        expect(ProjectIconRepository.remove).not.toHaveBeenCalled();
        expect(deps.projects.purgeDeleted).not.toHaveBeenCalled();
    });

    it('标记完成前重复触发被忽略：core.delete 只调一次', async () => {
        const deps = makeDeps();
        const pending = deferred<{ok: boolean; value: undefined}>();
        deps.projects.delete.mockImplementation(() => pending.promise);
        const service = createProjectsService(deps);

        const first = service.deleteMany(['p1']);
        expect(await service.deleteMany(['p1'])).toEqual({kind: 'ignored'});
        expect(deps.projects.delete).toHaveBeenCalledTimes(1);

        pending.resolve({ok: true, value: undefined});
        expect(await first).toEqual({kind: 'deleted'});
    });

    it('其他失败：原样带回 failed；后台清理本身抛错也不影响删除结果', async () => {
        const deps = makeDeps();
        const service = createProjectsService(deps);
        deps.projects.delete.mockImplementation(async () => ({
            ok: false as const,
            error: new AppError('CHAT_NOT_FOUND'),
        }));
        const verdict = await service.deleteMany(['ghost']);
        expect(verdict).toEqual({kind: 'failed', error: expect.any(AppError)});

        deps.projects.delete.mockImplementation(async () => ({
            ok: true,
            value: undefined,
        }));
        deps.projects.purgeDeleted.mockImplementation(async () => {
            throw new Error('db closed');
        });
        expect(await service.deleteMany(['p1'])).toEqual({kind: 'deleted'});
        await flush();
    });
});

describe('ProjectsService 图标（T-I1）', () => {
    it('iconChoices 一次返回全部项目的描述：读取失败与没有图标的项目不出现', async () => {
        // 复刻本文件 listChildren 的口径：显式重述 mockImplementation 的签名，绕开 jest.Mock 的 UnknownFunction 摩擦。
        const choiceOf = ProjectIconRepository.choiceOf as unknown as {
            mockImplementation: (fn: (appUi: unknown, projectId: string) => Promise<unknown>) => void;
        };
        choiceOf.mockImplementation(async (_appUi, projectId) => {
            if (projectId === 'p1') {
                return {ok: true, value: {kind: 'material', name: 'target'}};
            }
            if (projectId === 'p2') {
                return {ok: true, value: {kind: 'image', uri: 'file:///icons/p2.jpg?v=1'}};
            }
            return {ok: false, error: new Error('enoent')};
        });
        const service = createProjectsService(makeDeps());
        expect(await service.iconChoices(['p1', 'p2', 'p3'])).toEqual({
            p1: {kind: 'material', name: 'target'},
            p2: {kind: 'image', uri: 'file:///icons/p2.jpg?v=1'},
        });
    });

    it('选 Material / 选图片 / 移除各走各的 manager，且都带上 appUi', async () => {
        const service = createProjectsService(makeDeps());
        const {ProjectIconManager} = require('@/lib/manager/project-icon.manager');

        await service.setIconMaterial('p1', 'target');
        expect(ProjectIconManager.setMaterial).toHaveBeenCalledWith(
            expect.anything(),
            'p1',
            'target',
        );
        await service.setIconImage('p1');
        expect(ProjectIconManager.setImage).toHaveBeenCalledWith(
            expect.anything(),
            'p1',
        );
        await service.removeIcon('p1');
        expect(ProjectIconManager.remove).toHaveBeenCalledWith(
            expect.anything(),
            'p1',
        );
    });
});
