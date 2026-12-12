/**
 * T-S2 复制防重入（service 层）；T-D1 删除流程：标记 → 清内存（含子会话）→ 后台清理。
 * core 服务用 mock；会话级缓存（SessionViewCache / ChatTranscriptScrollCache）用真实实现。
 * 对象装配拍板后服务/仓储/管理器都改类、依赖改取值属性现取：core 项目/会话假件登记为
 * 核心条目（真仓储读条目），服务与管理器的行依赖填 fake-services 槽位再 new。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';
import {AppError} from '@novel-master/core/common';
import {CoreServices} from '@novel-master/core/registry';
import {SessionViewCache} from '@/lib/logic/chat/chat-session-view-cache';
import {ChatTranscriptScrollCache} from '@/lib/logic/chat/chat-transcript-scroll-cache';
import {CHAT_TRANSCRIPT_SCROLL_SCHEMA_VERSION} from '@/lib/model/chat/ChatTranscriptBridge';

jest.mock('@/lib/service/registry', () => ({
    Services: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
import {fakeServices} from '../test-utils/fake-services';
import {ProjectRepository} from '@/lib/repository/project/impl/project.repository';
import {ProjectsService} from '@/lib/service/projects/impl/projects.service';
import {ProjectLifecycleManager} from '@/lib/manager/project-lifecycle.manager';

const busyError = new AppError('PROJECT_BUSY');

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(res => {
        resolve = res;
    });
    return {promise, resolve};
}

function makeDeps(): Deps {
    const projects = {
        list: jest.fn(async () => []),
        get: jest.fn(),
        create: jest.fn(),
        rename: jest.fn(),
        delete: jest.fn(async () => ({ok: true, value: undefined})),
        copy: jest.fn(async () => ({
            ok: true,
            value: {id: 'copy', name: 'P (copy)'},
        })),
    };
    const sessions = {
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
    };
    const forgetSession = jest.fn();
    // 真仓储读核心条目假件：delete→markDeleted / listSessions→listByProject 的
    // 适配形态与服务内实际消费面一致（core 假件上的断言原样保留）。
    CoreServices.install({projects: projects as never, sessions: sessions as never});
    fakeServices('projectRepo', new ProjectRepository());
    fakeServices('projectLifecycleManager', new ProjectLifecycleManager());
    fakeServices('sessionStreamUnitManager', {forgetSession});
    return {projects, sessions, forgetSession} as unknown as Deps;
}

type Deps = {
    projects: Record<
        | 'list'
        | 'get'
        | 'create'
        | 'rename'
        | 'delete'
        | 'copy',
        jest.Mock
    >;
    /** core 会话假件（经核心条目供给真仓储；子会话展开用例直接操纵它）。 */
    sessions: Record<'listByProject' | 'listByParentSession', jest.Mock>;
    forgetSession: jest.Mock;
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
        const service = new ProjectsService();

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
        const service = new ProjectsService();
        expect(await service.copy('p1')).toEqual({ok: true, value: 'copied'});
        expect(deps.projects.copy).toHaveBeenCalledTimes(1);
    });

    it('core.copy 失败：错误原样带回，锁释放', async () => {
        const deps = makeDeps();
        deps.projects.copy.mockImplementation(async () => ({
            ok: false as const,
            error: new AppError('CHAT_NOT_FOUND'),
        }));
        const service = new ProjectsService();
        const copied = await service.copy('p1');
        expect(copied.ok).toBe(false);
        expect(service.copyingProjectIds().has('p1')).toBe(false);
    });
});

describe('ProjectsService deleteMany（T-D1）', () => {
    it('成功：一次标记整批 → 遗忘全部会话（含子会话）→ 清缓存 → 触发一次后台清理', async () => {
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
        const service = new ProjectsService();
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

        pending.resolve({ok: true, value: undefined});
        expect(await flow).toEqual({kind: 'deleted'});
        // 标记一完成 deleteMany 就返回：清内存还没跑完（一个会话都没遗忘）。
        expect(deps.forgetSession).not.toHaveBeenCalled();

        gate.resolve();
        // purge-deleted 的安排已收进 core 删除事务（Maintenance.schedule after-commit），
        // 「删除成功后安排 purge」断言由 packages/core/test/chat/chat.services.test.ts 承接。
        await waitFor(() => deps.forgetSession.mock.calls.length === 4);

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
    });

    it('忙碌：返回 busy，界面状态一个都不动（不遗忘、不清缓存、不触发清理）', async () => {
        const deps = makeDeps();
        deps.projects.delete.mockImplementation(async () => ({
            ok: false as const,
            error: busyError,
        }));
        const service = new ProjectsService();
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
    });

    it('标记完成前重复触发被忽略：core.delete 只调一次', async () => {
        const deps = makeDeps();
        const pending = deferred<{ok: boolean; value: undefined}>();
        deps.projects.delete.mockImplementation(() => pending.promise);
        const service = new ProjectsService();

        const first = service.deleteMany(['p1']);
        expect(await service.deleteMany(['p1'])).toEqual({kind: 'ignored'});
        expect(deps.projects.delete).toHaveBeenCalledTimes(1);

        pending.resolve({ok: true, value: undefined});
        expect(await first).toEqual({kind: 'deleted'});
    });

    it('其他失败：原样带回 failed', async () => {
        const deps = makeDeps();
        const service = new ProjectsService();
        deps.projects.delete.mockImplementation(async () => ({
            ok: false as const,
            error: new AppError('CHAT_NOT_FOUND'),
        }));
        const verdict = await service.deleteMany(['ghost']);
        expect(verdict).toEqual({kind: 'failed', error: expect.any(AppError)});
    });
});
