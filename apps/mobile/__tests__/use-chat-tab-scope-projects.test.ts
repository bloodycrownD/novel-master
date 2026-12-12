/**
 * 项目四个回调（新建、重命名、删除、复制）走 ProjectsService 后，useChatTabScope 这一层的落点：
 * 提示与刷新。T-D1 的界面侧断言：忙碌时提示且界面状态不变；删当前项目后当前项目落到列表第一个。
 * 项目删除遗忘子会话（原 T-AM1-3 的缺口已收）也在这里验。
 */
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import React, {useState} from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {AppError, Result} from '@novel-master/core/common';
import type {ChatProject, ChatSession} from '@novel-master/core/model/chat';
import {useChatTabScope} from '@/lib/hooks/chat/useChatTabScope';
import {SessionViewCache} from '../src/lib/logic/chat/chat-session-view-cache';
import {ChatTranscriptScrollCache} from '../src/lib/logic/chat/chat-transcript-scroll-cache';
import {CHAT_TRANSCRIPT_SCROLL_SCHEMA_VERSION} from '../src/lib/model/chat/ChatTranscriptBridge';

// useSessionList 的聚焦重拉走 @react-navigation 的 useFocusEffect：容器外的
// hook 挂法不触发 focus（与真实容器外行为一致），挂载拉取由 scope 的 mount
// effect 承担。
jest.mock('@react-navigation/native', () => ({
    useFocusEffect: () => undefined,
}));

jest.mock('../src/lib/logic/chat/chat-agent-meta', () => {
    const legacy = {
        loadChatAgentMeta: jest.fn(async () => ({
            ok: true,
            value: {
                source: 'session',
                agentId: 'a1',
                agentName: 'Agent',
                modelLabel: 'Model',
                tokenLabel: '',
                hasDedicatedModel: false,
                modelSource: 'session',
            },
        })),
    };
    return {...legacy, ChatAgentMeta: {load: legacy.loadChatAgentMeta}};
});

// hook 已切登记表取件（spec §10.4）：Services.get 接 fake-services 槽，
// chatPromptTokens / promptUpgrade 两槽承接树内取用（卸载 cleanup 会取 promptUpgrade）。
jest.mock('@/lib/service/registry', () => ({
    Services: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

import {fakeServices} from '../test-utils/fake-services';
import {ProjectsService} from '../src/lib/service/projects/impl/projects.service';
import {ProjectLifecycleManager} from '../src/lib/manager/project-lifecycle.manager';
fakeServices('chatPromptTokens', {loadResilient: jest.fn(async () => ''), isAgentRunInFlight: jest.fn(() => false)});
fakeServices('promptUpgrade', {cancelDelay: jest.fn(), cancel: jest.fn()});
// 依赖拆四槽（对象装配后服务/管理器无构造参数，类内取值属性查槽）：repo/core/遗忘三面
// 仍桥到 mockRuntime.projects|sessions 的同一批 jest 桩，断言面保持打在原 jest.fn 上，
// 语义不变；deleteMany 走 projectLifecycleManager 槽的真 deleteFlow（重复触发锁、
// busy/failed 判定都在真逻辑里跑）。
// 转发箭头延迟解引用 mockRuntime（槽装配在模块顶层，早于 mockRuntime 声明）。
fakeServices('projectRepo', {
    list: (...args: Parameters<typeof mockRuntime.projects.list>) => mockRuntime.projects.list(...args),
    get: (...args: Parameters<typeof mockRuntime.projects.get>) => mockRuntime.projects.get(...args),
    create: (...args: Parameters<typeof mockRuntime.projects.create>) => mockRuntime.projects.create(...args),
    rename: (...args: Parameters<typeof mockRuntime.projects.rename>) => mockRuntime.projects.rename(...args),
    markDeleted: (...args: Parameters<typeof mockRuntime.projects.delete>) => mockRuntime.projects.delete(...args),
    copy: (...args: Parameters<typeof mockRuntime.projects.copy>) => mockRuntime.projects.copy(...args),
    // 遗忘展开（evictProjectCaches 顶层+子会话）桥到 sessions 桩的同一数据源。
    listSessions: (...args: Parameters<typeof mockRuntime.sessions.listByProject>) => mockRuntime.sessions.listByProject(...args),
    listChildSessions: (...args: Parameters<typeof mockRuntime.sessions.listByParentSession>) => mockRuntime.sessions.listByParentSession(...args),
});
// core ProjectService 的 get 薄委托（hook 只调 get，其余桥同一批桩保替身完备）。
fakeServices('projects', {
    get: (...args: Parameters<typeof mockRuntime.projects.get>) => mockRuntime.projects.get(...args),
    list: () => mockRuntime.projects.list(),
    create: (...args: Parameters<typeof mockRuntime.projects.create>) => mockRuntime.projects.create(...args),
    rename: (...args: Parameters<typeof mockRuntime.projects.rename>) => mockRuntime.projects.rename(...args),
    delete: (...args: Parameters<typeof mockRuntime.projects.delete>) => mockRuntime.projects.delete(...args),
    copy: (...args: Parameters<typeof mockRuntime.projects.copy>) => mockRuntime.projects.copy(...args),
});
// 遗忘口转发到 manager 桩：删除成功用例断言 forgetSession 的调用面不变。
fakeServices('sessionStreamUnitManager', {forgetSession: (sessionId: string) => mockRuntime.sessionStreamUnitManager.forgetSession(sessionId)});
fakeServices('projectLifecycleManager', new ProjectLifecycleManager());
fakeServices('chatProjects', new ProjectsService());
fakeServices('chatSessions', {
    list: jest.fn(async () => ({ok: true as const, value: []})),
    activity: jest.fn(() => ({activeIds: new Set<string>(), interruptedIds: new Set<string>(), subscribe: () => () => undefined})),
    create: jest.fn(async () => ({ok: true as const, value: {id: 's-new', title: 'T'}})),
    rename: jest.fn(async () => ({ok: true as const, value: undefined})),
    copy: jest.fn(async () => ({ok: true as const, value: {id: 's-copy', title: 'T'}})),
    stop: jest.fn(() => true),
    remove: jest.fn(async () => ({ok: true as const, value: undefined})),
});
// files 槽（files 行）：挂载期只建句柄不调方法（list/read 在使用时才走），给空壳工厂桩。
fakeServices('files', {sessionVfs: jest.fn(() => ({})), openWorkplace: jest.fn(() => ({}))});
let projectRows: {
    id: string;
    name: string;
    createdAtMs: number;
    updatedAtMs: number;
}[] = [];

/** 只挂在 p1 下的顶层会话。 */
const p1Sessions = [
    {id: 'p1s1', title: 'S1', updatedAtMs: 1},
    {id: 'p1s2', title: 'S2', updatedAtMs: 2},
];

/** 桩会话补全成 ChatSession 全字段：桩只关心 id/title/updatedAtMs，其余按「在用态」补零值（断言面不读）。 */
function fakeSession(partial: {id: string; title: string; updatedAtMs: number}): ChatSession {
    return {...partial, projectId: 'p1', parentSessionId: null, createdAtMs: 0, deletedAtMs: null, copyStatus: null, copySourceSessionId: null, copySourceSeq: null};
}

const busyError = new AppError('PROJECT_BUSY');

/** 等后台的清内存跑完；超时抛错而不是让断言读到半截状态。 */
async function waitFor(predicate: () => boolean): Promise<void> {
    for (let i = 0; i < 200 && !predicate(); i++) {
        await act(async () => {
            await new Promise(resolve => setTimeout(resolve, 0));
        });
    }
    if (!predicate()) {
        throw new Error('waitFor 超时');
    }
}

/** 把带具体签名的 jest.fn 放宽成任意 mock，方便在用例里换成别的返回值。 */
function mock(fn: (...args: never[]) => unknown): jest.Mock {
    return fn as unknown as jest.Mock;
}

const mockRuntime = {
    projects: {
        list: jest.fn(async () => projectRows),
        // 桩返回 Result 工厂实例（贴 ProjectPort 真类型，桥接类型闭合）；get 的 find
        // 假设调用方传存在的 id（找不到时运行时仍 undefined，类型上显式声明）。
        get: jest.fn(async (id: string): Promise<Result<ChatProject, AppError>> => Result.ok(projectRows.find(project => project.id === id) as ChatProject)),
        create: jest.fn(async (name: string): Promise<Result<ChatProject, AppError>> => Result.ok({id: 'p-new', name, createdAtMs: 0, updatedAtMs: 0})),
        rename: jest.fn(async (id: string, name: string): Promise<Result<ChatProject, AppError>> => Result.ok({id, name, createdAtMs: 0, updatedAtMs: 0})),
        delete: jest.fn(async (): Promise<Result<void, AppError>> => Result.ok(undefined)),
        purgeDeleted: jest.fn(async () => ({ok: true, value: 0})),
        copy: jest.fn(async (): Promise<Result<ChatProject, AppError>> => Result.ok({id: 'p-copy', name: 'P (copy)', createdAtMs: 3, updatedAtMs: 3})),
    },
    sessions: {
        // 复刻 core：listByProject 只返回顶层会话，子会话经 listByParentSession 展开。
        listByProject: jest.fn(async (projectId: string): Promise<Result<ChatSession[], AppError>> => Result.ok((projectId === 'p1' ? p1Sessions : []).map(session => fakeSession({id: session.id, title: session.title, updatedAtMs: session.updatedAtMs})))),
        listByParentSession: jest.fn(async (parentSessionId: string): Promise<Result<ChatSession[], AppError>> => Result.ok(parentSessionId === 'p1s1' ? [fakeSession({id: 'p1s1c1', title: 'S1 子', updatedAtMs: 3})] : [])),
        delete: jest.fn(async () => ({ok: true, value: undefined})),
        purgeDeleted: jest.fn(async () => ({ok: true, value: 0})),
        resumeCopies: jest.fn(async () => ({ok: true, value: 0})),
        get: jest.fn(async (id: string) => ({ok: true, value: {id, projectId: 'p1'}})),
        getComposerDraftJson: jest.fn(async () => ({ok: true, value: null})),
        setComposerDraftJson: jest.fn(async () => ({ok: true, value: true})),
    },
    state: {
        getCurrentModelId: jest.fn(async () => ({
            ok: true,
            value: 'openai/gpt-4o-mini',
        })),
    },
    sessionStreamUnitManager: {
        activeSessionIds: jest.fn((): string[] => []),
        interruptedSessionIds: jest.fn(() => new Set<string>()),
        subscribe: jest.fn(() => () => undefined),
        stop: jest.fn(() => true),
        forgetSession: jest.fn(),
    },
    vfs: jest.fn(() => ({})),
    workplace: Object.assign(jest.fn(() => ({})), {forProject: () => ({}), forSession: () => ({})}),
};

const mockShowToast = jest.fn();
const mockSetCurrentProject = jest.fn(async () => undefined);

/** 本文件挂过的 renderer；统一在 afterEach 里于 act 内卸载。 */
const mounted: TestRenderer.ReactTestRenderer[] = [];

afterEach(async () => {
    await act(async () => {
        for (const renderer of mounted.splice(0)) {
            renderer.unmount();
        }
    });
});

/**
 * 挂载并排空挂载即发起的异步读。refreshScope 模拟 MobileScope.load 的对账：
 * 当前项目不在列表里时，指针落到列表第一个。
 */
async function mountScope(initialProjectId = 'p1') {
    let api: ReturnType<typeof useChatTabScope> | undefined;
    function Harness() {
        const [projectId, setProjectId] = useState<string | undefined>(
            initialProjectId,
        );
        api = useChatTabScope({
            appUi: undefined,
            projectId,
            sessionId: 'p1s1',
            setCurrentProject: mockSetCurrentProject,
            setCurrentSession: jest.fn(async () => undefined),
            refreshScope: jest.fn(async () => {
                setProjectId(
                    projectRows.some(project => project.id === projectId)
                        ? projectId
                        : projectRows[0]?.id,
                );
            }),
            showToast: mockShowToast,
            navigation: {navigate: jest.fn()} as unknown as Parameters<
                typeof useChatTabScope
            >[0]['navigation'],
        });
        return null;
    }
    await act(async () => {
        mounted.push(TestRenderer.create(React.createElement(Harness)));
    });
    return () => api!;
}

beforeEach(() => {
    jest.clearAllMocks();
    projectRows = [
        {id: 'p1', name: 'P1', createdAtMs: 1, updatedAtMs: 1},
        {id: 'p2', name: 'P2', createdAtMs: 2, updatedAtMs: 2},
    ];
    mock(mockRuntime.projects.delete).mockImplementation(async () => ({
        ok: true,
        value: undefined,
    }));
    SessionViewCache.clearAll();
    ChatTranscriptScrollCache.clearAll();
});

describe('useChatTabScope 项目删除', () => {
    it('成功：core.delete 恰一次、参数是整批 id；顶层与子会话都被遗忘；会话级缓存按项目清；刷新执行', async () => {
        const getApi = await mountScope();
        SessionViewCache.set(SessionViewCache.key('p1', 'p1s1'), {
            messages: [],
            hasMoreMessages: false,
        });
        ChatTranscriptScrollCache.set(
            ChatTranscriptScrollCache.key('p1', 'p1s1'),
            {
                schemaVersion: CHAT_TRANSCRIPT_SCROLL_SCHEMA_VERSION,
                offsetY: 1,
                nearBottom: false,
            },
        );
        SessionViewCache.set(SessionViewCache.key('p2', 'p2s1'), {
            messages: [],
            hasMoreMessages: false,
        });

        let ok!: boolean;
        await act(async () => {
            projectRows = [projectRows[1]];
            ok = await getApi().handleDeleteProjects(['p1']);
        });

        expect(ok).toBe(true);
        expect(mockRuntime.projects.delete.mock.calls).toEqual([[['p1']]]);
        // 清内存在 deleteMany 返回后于后台进行，这里等到遗忘全部会话为止。
        await waitFor(
            () =>
                mockRuntime.sessionStreamUnitManager.forgetSession.mock.calls
                    .length >= 3,
        );
        expect(
            mockRuntime.sessionStreamUnitManager.forgetSession.mock.calls
                .map((call: unknown[]) => call[0])
                .sort(),
        ).toEqual(['p1s1', 'p1s1c1', 'p1s2']);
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
        ).toBeDefined();
        expect(getApi().projects).toEqual([
            {id: 'p2', name: 'P2', createdAtMs: 2, updatedAtMs: 2},
        ]);
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('忙碌：提示「删除失败，会话正在生成中」，界面状态不变（不刷新、项目仍在、缓存仍在）', async () => {
        const getApi = await mountScope();
        SessionViewCache.set(SessionViewCache.key('p1', 'p1s1'), {
            messages: [],
            hasMoreMessages: false,
        });
        mock(mockRuntime.projects.delete).mockImplementation(async () => ({
            ok: false,
            error: busyError,
        }));
        const listCallsBefore = mockRuntime.projects.list.mock.calls.length;

        let ok!: boolean;
        await act(async () => {
            ok = await getApi().handleDeleteProjects(['p1']);
        });

        expect(ok).toBe(false);
        expect(mockShowToast).toHaveBeenCalledTimes(1);
        expect(mockShowToast).toHaveBeenCalledWith('删除失败，会话正在生成中');
        expect(mockRuntime.projects.list.mock.calls.length).toBe(
            listCallsBefore,
        );
        expect(getApi().projects.map(project => project.id)).toEqual([
            'p1',
            'p2',
        ]);
        expect(getApi().currentProject?.id).toBe('p1');
        expect(
            SessionViewCache.get(SessionViewCache.key('p1', 'p1s1')),
        ).toBeDefined();
        expect(
            mockRuntime.sessionStreamUnitManager.forgetSession,
        ).not.toHaveBeenCalled();
    });

    it('其他失败：提示「删除失败：<原因>」，界面状态不变', async () => {
        const getApi = await mountScope();
        mock(mockRuntime.projects.delete).mockImplementation(async () => ({
            ok: false,
            error: new Error('db locked'),
        }));
        const listCallsBefore = mockRuntime.projects.list.mock.calls.length;

        let ok!: boolean;
        await act(async () => {
            ok = await getApi().handleDeleteProjects(['p1']);
        });

        expect(ok).toBe(false);
        expect(mockShowToast).toHaveBeenCalledWith('删除失败：db locked', {kind: 'error'});
        expect(mockRuntime.projects.list.mock.calls.length).toBe(
            listCallsBefore,
        );
        expect(getApi().projects.map(project => project.id)).toEqual([
            'p1',
            'p2',
        ]);
    });

    it('删除当前项目后，当前项目落到列表第一个', async () => {
        const getApi = await mountScope('p1');
        expect(getApi().currentProject?.id).toBe('p1');

        await act(async () => {
            projectRows = [projectRows[1]];
            await getApi().handleDeleteProjects(['p1']);
        });

        expect(getApi().currentProject?.id).toBe('p2');
        expect(getApi().sessions).toEqual([]);
    });

    it('标记完成前重复触发：第二次直接返回 false，core.delete 仍只有一次', async () => {
        const getApi = await mountScope();
        let release!: () => void;
        const pending = new Promise<void>(resolve => {
            release = resolve;
        });
        mock(mockRuntime.projects.delete).mockImplementation(async () => {
            await pending;
            return {ok: true, value: undefined};
        });

        let first!: Promise<boolean>;
        let second!: boolean;
        await act(async () => {
            first = getApi().handleDeleteProjects(['p1']);
            second = await getApi().handleDeleteProjects(['p1']);
            release();
            projectRows = [projectRows[1]];
        });
        const firstResult = await first;

        expect(second).toBe(false);
        expect(firstResult).toBe(true);
        expect(mockRuntime.projects.delete).toHaveBeenCalledTimes(1);
    });
});

describe('useChatTabScope 新建 / 重命名 / 复制', () => {
    it('复制：调 core.copy，刷新列表，当前项目不变', async () => {
        const getApi = await mountScope();
        mockSetCurrentProject.mockClear();

        let ok!: boolean;
        await act(async () => {
            projectRows = [
                ...projectRows,
                {
                    id: 'p-copy',
                    name: 'P (copy)',
                    createdAtMs: 3,
                    updatedAtMs: 3,
                },
            ];
            ok = await getApi().handleCopyProject('p1');
        });

        expect(ok).toBe(true);
        expect(mockRuntime.projects.copy.mock.calls).toEqual([['p1']]);
        expect(getApi().projects.map(project => project.id)).toEqual([
            'p1',
            'p2',
            'p-copy',
        ]);
        expect(getApi().currentProject?.id).toBe('p1');
        expect(mockSetCurrentProject).not.toHaveBeenCalled();
    });

    it('复制失败：提示且列表不变', async () => {
        const getApi = await mountScope();
        mock(mockRuntime.projects.copy).mockImplementation(async () => ({
            ok: false,
            error: new Error('disk full'),
        }));

        let ok!: boolean;
        await act(async () => {
            ok = await getApi().handleCopyProject('p1');
        });

        expect(ok).toBe(false);
        expect(mockShowToast).toHaveBeenCalledWith('复制失败：disk full', {kind: 'error'});
        expect(getApi().projects.map(project => project.id)).toEqual([
            'p1',
            'p2',
        ]);
    });

    it('新建：调 core.create 并把当前项目切到新项目', async () => {
        const getApi = await mountScope();
        let ok!: boolean;
        await act(async () => {
            ok = await getApi().handleCreateProject('新项目');
        });
        expect(ok).toBe(true);
        expect(mockRuntime.projects.create.mock.calls).toEqual([['新项目']]);
        expect(mockSetCurrentProject).toHaveBeenCalledWith('p-new');
    });

    it('重命名：调 core.rename 并刷新列表', async () => {
        const getApi = await mountScope();
        (
            mockRuntime.projects.rename as unknown as {
                mockImplementation: (
                    fn: (
                        id: string,
                        name: string,
                    ) => Promise<{
                        ok: boolean;
                        value: {id: string; name: string};
                    }>,
                ) => void;
            }
        ).mockImplementation(async (id: string, name: string) => {
            projectRows = projectRows.map(project =>
                project.id === id ? {...project, name} : project,
            );
            return {ok: true, value: {id, name}};
        });
        let ok!: boolean;
        await act(async () => {
            ok = await getApi().handleRenameProject('p2', '改名');
        });
        expect(ok).toBe(true);
        expect(mockRuntime.projects.rename.mock.calls).toEqual([
            ['p2', '改名'],
        ]);
        expect(getApi().projects.map(project => project.name)).toEqual([
            'P1',
            '改名',
        ]);
    });

    it('新建失败：提示且返回 false', async () => {
        const getApi = await mountScope();
        mock(mockRuntime.projects.create).mockImplementation(async () => ({
            ok: false,
            error: new Error('db locked'),
        }));
        let ok!: boolean;
        await act(async () => {
            ok = await getApi().handleCreateProject('x');
        });
        expect(ok).toBe(false);
        expect(mockShowToast).toHaveBeenCalledWith('创建失败：db locked', {kind: 'error'});
    });
});
