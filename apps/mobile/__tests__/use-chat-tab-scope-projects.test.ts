/**
 * 项目四个回调（新建、重命名、删除、复制）走 ProjectsService 后，useChatTabScope 这一层的落点：
 * 提示与刷新。T-D1 的界面侧断言：忙碌时提示且界面状态不变；删当前项目后当前项目落到列表第一个。
 * 项目删除遗忘子会话（原 T-AM1-3 的缺口已收）也在这里验。
 */
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import React, {useState} from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {AppError} from '@novel-master/core/errors';
import type {MobileNovelMasterRuntime} from '@/runtime/types';
import {useChatTabScope} from '../src/features/chat/hooks/useChatTabScope';
import {SessionViewCache} from '../src/services/chat-session-view-cache';
import {ChatTranscriptScrollCache} from '../src/services/chat-transcript-scroll-cache';
import {CHAT_TRANSCRIPT_SCROLL_SCHEMA_VERSION} from '../src/components/chat/ChatTranscriptBridge';

// useSessionList 的聚焦重拉走 @react-navigation 的 useFocusEffect：容器外的
// hook 挂法不触发 focus（与真实容器外行为一致），挂载拉取由 scope 的 mount
// effect 承担。
jest.mock('@react-navigation/native', () => ({
    useFocusEffect: () => undefined,
}));

jest.mock('../src/services/chat-agent-meta', () => {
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

jest.mock('../src/services/chat-prompt-tokens.service', () => ({
    ChatPromptTokenLabel: {loadResilient: jest.fn(async () => '')},
    PreciseUpgrade: {cancelDelay: jest.fn(), cancel: jest.fn()},
}));

jest.mock('@/lib/repository/project-icon.repository', () => ({
    ProjectIconRepository: {
        remove: jest.fn(async () => ({ok: true, value: undefined})),
        choiceOf: jest.fn(async () => ({ok: true, value: null})),
    },
}));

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
        get: jest.fn(async (id: string) => ({
            ok: true,
            value: projectRows.find(project => project.id === id),
        })),
        create: jest.fn(async (name: string) => ({
            ok: true,
            value: {id: 'p-new', name},
        })),
        rename: jest.fn(async (id: string, name: string) => ({
            ok: true,
            value: {id, name},
        })),
        delete: jest.fn(async () => ({ok: true, value: undefined})),
        purgeDeleted: jest.fn(async () => ({ok: true, value: 0})),
        copy: jest.fn(async () => ({
            ok: true,
            value: {id: 'p-copy', name: 'P (copy)'},
        })),
    },
    sessions: {
        // 复刻 core：listByProject 只返回顶层会话，子会话经 listByParentSession 展开。
        listByProject: jest.fn(async (projectId: string) => ({
            ok: true,
            value: (projectId === 'p1' ? p1Sessions : []).map(session => ({
                id: session.id,
                title: session.title,
                updatedAtMs: session.updatedAtMs,
            })),
        })),
        listByParentSession: jest.fn(async (parentSessionId: string) => ({
            ok: true,
            value:
                parentSessionId === 'p1s1'
                    ? [{id: 'p1s1c1', title: 'S1 子', updatedAtMs: 3}]
                    : [],
        })),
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
    sessionVfs: jest.fn(() => ({})),
    workplace: jest.fn(() => ({})),
    projectVfs: jest.fn(() => ({})),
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
            runtime: mockRuntime as unknown as MobileNovelMasterRuntime,
            sessions: mockRuntime.sessions as unknown as Parameters<
                typeof useChatTabScope
            >[0]['sessions'],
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
        expect(mockShowToast).toHaveBeenCalledWith('删除失败：db locked');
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
        expect(mockShowToast).toHaveBeenCalledWith('复制失败：disk full');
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
        expect(mockShowToast).toHaveBeenCalledWith('创建失败：db locked');
    });
});
