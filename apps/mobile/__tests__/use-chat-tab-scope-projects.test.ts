/**
 * 项目四个回调（新建、重命名、删除、复制）走 ProjectsService 后，useChatTabScope 这一层的落点：
 * 提示与刷新。T-D1 的界面侧断言：忙碌时提示且界面状态不变；删当前项目后当前项目落到列表第一个。
 * 复制防重与删除清内存编排已收进核心包（PROJECT_BUSY_COPYING 静默、EVENT_PROJECT_DELETE 事件
 * 驱动清缓存）：手机端重复触发不再拦截，删除只透传核心包结果后刷新界面。
 */
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import React, {useState} from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {AppError, Result} from '@novel-master/core/common';
import type { Project } from '@novel-master/core/model/project';
import type { Session } from '@novel-master/core/model/session';
import {useChatTabScope} from '@/lib/hooks/chat/useChatTabScope';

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

// hook 已切登记表取件（spec §10.4）：Container.get 接 fake-services 槽，
// chatPromptTokens / promptUpgrade 两槽承接树内取用（卸载 cleanup 会取 promptUpgrade）。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

import {fakeServices} from '../test-utils/fake-services';
fakeServices('chatPromptTokens', {loadResilient: jest.fn(async () => ({ok: true as const, value: ''})), isAgentRunInFlight: jest.fn(() => false)});
fakeServices('promptUpgrade', {cancelDelay: jest.fn(), cancel: jest.fn()});
// 手机端单服务收口：useChatTabScope 直接取 sessionService / projectService 两个槽。
// projectService 的读写转发到 mockRuntime.projects 的同一批 jest 桩（断言面不变），
// 成功的新建 / 复制 / 删除触发订阅通知，模拟核心事件驱动的清单重拉。
const projectChangeListeners = new Set<() => void>();
function notifyProjectChanges(): void {
    for (const listener of [...projectChangeListeners]) {
        listener();
    }
}
fakeServices('projectService', {
    list: async () => Result.ok(await mockRuntime.projects.list()),
    getById: (...args: Parameters<typeof mockRuntime.projects.get>) => mockRuntime.projects.get(...args),
    create: async (name: string) => {
        const created = await mockRuntime.projects.create(name);
        if (created.ok) {
            notifyProjectChanges();
        }
        return created;
    },
    rename: (...args: Parameters<typeof mockRuntime.projects.rename>) => mockRuntime.projects.rename(...args),
    deleteByIds: async (ids: readonly string[]) => {
        const deleted = await mockRuntime.projects.delete(ids);
        if (deleted.ok) {
            notifyProjectChanges();
        }
        return deleted;
    },
    copy: async (id: string) => {
        const copied = await mockRuntime.projects.copy(id);
        if (copied.ok) {
            notifyProjectChanges();
        }
        return copied;
    },
    subscribeChanges: (listener: () => void) => {
        projectChangeListeners.add(listener);
        return () => {
            projectChangeListeners.delete(listener);
        };
    },
});
fakeServices('sessionService', {
    listByProject: (...args: Parameters<typeof mockRuntime.sessions.listByProject>) => mockRuntime.sessions.listByProject(...args),
    // 生产清单加载已切 queryByParams（顶层会话 = parentSessionId:null），转发到同一批 listByProject 桩。
    queryByParams: async (params: {projectId: string}): Promise<Result<Session[], AppError>> =>
        mockRuntime.sessions.listByProject(params.projectId),
    activity: () => ({activeIds: new Set<string>(), interruptedIds: new Set<string>(), subscribe: () => () => undefined}),
    subscribeChanges: () => () => undefined,
    create: async () => Result.ok({id: 's-new', title: 'T'}),
    rename: async (id: string, title: string) => Result.ok({id, title}),
    copy: async () => Result.ok({id: 's-copy', title: 'T'}),
    stop: () => Result.ok(undefined),
    delete: async () => Result.ok(undefined),
});
// eventService 槽：useChatTabScope 挂载链经它订阅项目变化（subscribeProjectChanges）。
// 接进 projectChangeListeners：copy/create/delete 成功后的 notifyProjectChanges 才能
// 触发这条订阅驱动清单重拉（生产就是事件总线 → EventService → subscribeProjectChanges）。
fakeServices('eventService', {
    subscribeProjectChanges: (listener: () => void) => {
        projectChangeListeners.add(listener);
        return () => {
            projectChangeListeners.delete(listener);
        };
    },
    subscribeSessionChanges: jest.fn(() => () => undefined),
    subscribeTransfers: jest.fn(() => () => undefined),
});
// files 槽（files 行）：挂载期只建句柄不调方法（list/read 在使用时才走），给空壳工厂桩。
fakeServices('files', {sessionVfs: jest.fn(() => ({})), openWorkplace: jest.fn(() => ({}))});
// chatSessionsApi 槽：挂载链的 meta 查询与当前模型读口按 Result 形态放行。
fakeServices('chatSessionsApi', {
    loadAgentMeta: jest.fn(async () => ({
        ok: true as const,
        value: {source: 'session', agentId: 'a1', agentName: 'Agent', modelLabel: 'Model', tokenLabel: '', hasDedicatedModel: false, modelSource: 'session'},
    })),
    getCurrentModelId: jest.fn(async () => ({ok: true as const, value: 'openai/gpt-4o-mini'})),
    resolveModelDisplayLabel: jest.fn(async () => ({exists: true})),
});
// vfsService 槽（useChatTabScope 渲染期现取）：本套件不点聊天链接，给空壳。
fakeServices('vfsService', {ls: jest.fn(async () => ({ok: true as const, value: []})), tree: jest.fn(async () => ({ok: true as const, value: []}))});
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

/** 桩会话补全成 Session 全字段：桩只关心 id/title/updatedAtMs，其余按「在用态」补零值（断言面不读）。 */
function fakeSession(partial: {id: string; title: string; updatedAtMs: number}): Session {
    return {...partial, projectId: 'p1', parentSessionId: null, createdAtMs: 0, deletedAtMs: null, agentConfig: null, copyStatus: null, copySourceSessionId: null, copySourceSeq: null};
}

const busyError = new AppError('PROJECT_BUSY');

/** 把带具体签名的 jest.fn 放宽成任意 mock，方便在用例里换成别的返回值。 */
function mock(fn: (...args: never[]) => unknown): jest.Mock {
    return fn as unknown as jest.Mock;
}

const mockRuntime = {
    projects: {
        list: jest.fn(async () => projectRows),
        // 桩返回 Result 工厂实例（贴 ProjectPort 真类型，桥接类型闭合）；get 的 find
        // 假设调用方传存在的 id（找不到时运行时仍 undefined，类型上显式声明）。
        get: jest.fn(async (id: string): Promise<Result<Project, AppError>> => Result.ok(projectRows.find(project => project.id === id) as Project)),
        create: jest.fn(async (name: string): Promise<Result<Project, AppError>> => Result.ok({id: 'p-new', name, createdAtMs: 0, updatedAtMs: 0})),
        rename: jest.fn(async (id: string, name: string): Promise<Result<Project, AppError>> => Result.ok({id, name, createdAtMs: 0, updatedAtMs: 0})),
        delete: jest.fn(async (_ids: readonly string[]): Promise<Result<void, AppError>> => Result.ok(undefined)),
        copy: jest.fn(async (_id: string): Promise<Result<Project, AppError>> => Result.ok({id: 'p-copy', name: 'P (copy)', createdAtMs: 3, updatedAtMs: 3})),
    },
    sessions: {
        // 复刻 core：listByProject 只返回顶层会话，子会话经 listByParentSession 展开。
        listByProject: jest.fn(async (projectId: string): Promise<Result<Session[], AppError>> => Result.ok((projectId === 'p1' ? p1Sessions : []).map(session => fakeSession({id: session.id, title: session.title, updatedAtMs: session.updatedAtMs})))),
        listByParentSession: jest.fn(async (parentSessionId: string): Promise<Result<Session[], AppError>> => Result.ok(parentSessionId === 'p1s1' ? [fakeSession({id: 'p1s1c1', title: 'S1 子', updatedAtMs: 3})] : [])),
        delete: jest.fn(async () => ({ok: true, value: undefined})),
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
});

describe('useChatTabScope 项目删除', () => {
    it('成功：core.delete 恰一次、参数是整批 id；刷新执行（清内存改由核心包事件订阅承接）', async () => {
        const getApi = await mountScope();

        let ok!: boolean;
        await act(async () => {
            projectRows = [projectRows[1]];
            ok = await getApi().handleDeleteProjects(['p1']);
        });

        expect(ok).toBe(true);
        expect(mockRuntime.projects.delete.mock.calls).toEqual([[['p1']]]);
        expect(getApi().projects).toEqual([
            {id: 'p2', name: 'P2', createdAtMs: 2, updatedAtMs: 2},
        ]);
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('忙碌：提示「删除失败，会话正在生成中」，界面状态不变（不刷新、项目仍在）', async () => {
        const getApi = await mountScope();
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

    it('重复触发不再被手机端拦截（删除中锁收进核心包）：core.delete 每次触发都调', async () => {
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
        let second!: Promise<boolean>;
        await act(async () => {
            first = getApi().handleDeleteProjects(['p1']);
            second = getApi().handleDeleteProjects(['p1']);
            release();
        });
        // 原第二次静默返回 false 的分支已删：两次都透传核心包结果（重复删除的
        // 「项目不存在或已删除」拒绝语义由核心包测试承接）。
        expect(await second).toBe(true);
        expect(await first).toBe(true);
        expect(mockRuntime.projects.delete).toHaveBeenCalledTimes(2);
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

    it('复制中重复触发：核心包返回 PROJECT_BUSY_COPYING，界面保持静默', async () => {
        const getApi = await mountScope();
        mock(mockRuntime.projects.copy).mockImplementation(async () => ({
            ok: false,
            error: new AppError('PROJECT_BUSY_COPYING'),
        }));

        let ok!: boolean;
        await act(async () => {
            ok = await getApi().handleCopyProject('p1');
        });

        expect(ok).toBe(false);
        expect(mockShowToast).not.toHaveBeenCalled();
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
