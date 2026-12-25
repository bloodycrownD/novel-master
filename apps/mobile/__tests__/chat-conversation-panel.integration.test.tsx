import React, {useRef} from 'react';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';

const mockReload = jest.fn(async () => undefined);

// 生命周期流水（跨会话重挂回归锁的断言面）：mock 组件 mount/unmount 各记一行，
// 用例按 toEqual 断言完整序列（mount→unmount→mount / 仅一次 mount）。
const mockVfsLifecycle: string[] = [];

// Step 13 起文件浏览器拆为「hook（内层组件里调）+ ui 纯组件」：mock 接缝随之
// 改为 hook（handle.reload 供面板切入 workspace 时调用）与纯组件（mount/unmount
// 生命周期流水，跨会话重挂回归锁的断言面）。
jest.mock('@/lib/hooks/vfs/useVfsFileManager', () => ({
    useVfsFileManager: () => ({
        handle: {
            canGoUp: () => false,
            goUp: () => undefined,
            reload: mockReload,
        },
    }),
}));

jest.mock('../src/components/vfs/VfsFileManager', () => {
    const React = require('react');
    return {
        VfsFileManager: () => {
            React.useEffect(() => {
                mockVfsLifecycle.push('mount');
                return () => {
                    mockVfsLifecycle.push('unmount');
                };
            }, []);
            return null;
        },
    };
});

// ChatMetaBar 的可交互骨架（au/B-1 / au/G-4 用例的断言面）：把 onPressAgent
// 暴露为可按压节点，测试经 testID 触发；meta 仅供透传，不消费。
jest.mock('../src/components/chat/ChatMetaBar', () => {
    const mockReact = require('react');
    return {
        ChatMetaBar: (props: {onPressAgent?: () => void}) =>
            mockReact.createElement('View', {
                testID: 'chat-meta-agent-card',
                onPress: props.onPressAgent,
            }),
    };
});
jest.mock('../src/components/chat/ChatStreamMetricsBarLive', () => ({
    ChatStreamMetricsBarLive: () => null,
}));

// 统一宿主 mock（chat-webview-unify Step 7：webview 分支改挂 ChatConversationWebView，
// 单实例承载转录 + dock）。组件本体渲染 null，props 与挂载流水是面板接线的
// 观察面：①抓 props（面板→宿主的 props 面回归锁）；②记 mount/unmount 流水
// （切会话 key 重挂回归锁）。Step 3 起面板不再走 commitSyntheticAssistantRow
// 命令式通道（中断现场走流式行投影），mock 的 ref 方法面随之为空。
const mockWebViewPropsList: Array<Record<string, unknown>> = [];
const mockWebViewLifecycle: string[] = [];
jest.mock('../src/components/chat/ChatConversationWebView', () => {
    const mockReact = require('react');
    return {
        ChatConversationWebView: mockReact.forwardRef((props: unknown) => {
            mockWebViewPropsList.push(props as Record<string, unknown>);
            mockReact.useEffect(() => {
                mockWebViewLifecycle.push('mount');
                return () => {
                    mockWebViewLifecycle.push('unmount');
                };
            }, []);
            return null;
        }),
    };
});

// composer controller 的运行时依赖（webview 分支会真挂 controller）。
// 面板测试关心的是布局/接线/中断现场，controller 内部行为由
// use-chat-composer-controller.test.tsx 单独覆盖，这里只把外部依赖喂到不抛。
// 树内 controller 已切 registry 取件（spec §10.4）：按槽供替身——薄委托面走
// 真工厂（chatSessionsApi/chatMessages/chatConfig），字面量假 deps 见 installFakeServices。
// 树内 composer 控制器已切 registry 取件（Container.get('projectComposerStatus')）：
// Container.get 接 fake-services 槽，投影给静默桩（spec §10.4）。
jest.mock('../src/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
import {fakeServices, resetFakeServices} from '../test-utils/fake-services';
import {SessionsApi} from '../src/lib/service/chat/impl/sessions-api.service';
import {MessagesService} from '../src/lib/service/chat/impl/messages.service';
import {ChatConfigService} from '../src/lib/service/chat-config/impl/chat-config.service';
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
}));

// 原生输入 dock 的接线观察面（composer-native-2026-10 Step 5）：mock 掉
// NativeChatComposer，①抓 props（面板 → composer 的 props 面回归锁）；
// ②经 ref 暴露可记录的 setText（M7 命令式通道落点的断言面）。组件本体渲染
// null——dock 内部行为（胶囊/粘贴门控）由 native-composer*.test.tsx 覆盖。
const mockComposerSetText = jest.fn();
const mockComposerPropsList: Array<Record<string, unknown>> = [];
jest.mock('../src/components/chat/NativeChatComposer', () => {
    const mockReact = require('react');
    return {
        NativeChatComposer: mockReact.forwardRef(
            (props: unknown, ref: React.Ref<unknown>) => {
                mockComposerPropsList.push(props as Record<string, unknown>);
                mockReact.useImperativeHandle(ref, () => ({
                    setText: mockComposerSetText,
                    focus: () => undefined,
                    blur: () => undefined,
                }));
                return null;
            },
        ),
    };
});
// 两个 RN Modal 选择器（面板直挂）：只挡掉真实 Modal 依赖。
jest.mock('../src/components/vfs/FileReferencePicker', () => ({
    FileReferencePicker: () => null,
}));
jest.mock('../src/components/skills/SkillPicker', () => ({
    SkillPicker: () => null,
}));
jest.mock('../src/components/chat/MessageEditModal', () => ({
    MessageEditModal: () => null,
}));
jest.mock('../src/components/provider/ModelPickerModal', () => ({
    ModelPickerModal: () => null,
}));
jest.mock('../src/components/agents/AgentPickerModal', () => ({
    AgentPickerModal: () => null,
}));
jest.mock('../src/ui/sheet/BottomSheetMenu', () => ({
    BottomSheetMenu: () => null,
}));
// BottomSheetMenu 的骨架（ModalShell）内部用 useTheme，mock 掉避免拉起 runtime 链。
// tokens 带 9 键：原生 composer 的 theme props 断言面（hostThemeFromTokens 映射）。
jest.mock('../src/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#000',
            text: '#fff',
            textSecondary: '#ccc',
            primary: '#08f',
            selection: '#08f55',
            danger: '#f55',
            surface: '#111',
            borderLight: '#222',
        },
    }),
}))

jest.mock('../src/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#000',
            text: '#fff',
            textSecondary: '#ccc',
            primary: '#08f',
            selection: '#08f55',
            danger: '#f55',
            surface: '#111',
            borderLight: '#222',
        },
    }),
}));
// toast 记录用模块级 mock：组件每次渲染取到的 showToast 是同一实例，
// 断言（重选/锁定提示文案）才能拿到调用记录。
const mockShowToast = jest.fn();
jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

import {ChatConversationPanel} from '@/components/chat/ChatConversationPanel';
import type {VfsFileManagerHandle} from '@/lib/hooks/vfs/useVfsFileManager';
import {ChatComposerDraft} from '../src/lib/logic/chat/composer-draft';
import {ComposerDraftSchema} from '@novel-master/core/model/chat';
import {AttachmentChip} from '@novel-master/core/model/chat/presentation/attachment-chip';
import {Tokens} from '@/ui/theme/tokens';
import {coreT} from '@/lib/utils/i18n/core';

// descriptor 化兼容 shim：断言与组件实现同口径（attachmentChip → coreT 渲染）。
const chipText = (d: ReturnType<typeof AttachmentChip.fromAttachment>): string => (d == null ? '' : coreT(d as never));

/** chatSessionsApi 薄委托的 sessions 假件（草稿读写口，水化/自愈用例按需替换成员）。 */
const mockSessionsDeps: Record<string, jest.Mock> = {};
/** chatMessages 投影出的流式单元编排器假件（发送分支 startRun / 中断 stop）。 */
const mockStreamUnitManager: Record<string, jest.Mock> = {};

/**
 * 按槽装够 controller 跑起来的替身服务（薄委托面走真工厂 + 字面量假 deps，
 * spec §10.2/§10.4）。本文件不覆盖 controller 语义（那是
 * use-chat-composer-controller.test.tsx 的职责），只保证它挂上去不抛、且草稿
 * store 不跨用例残留。beforeEach 重装：被用例替换过的假件成员（startRun /
 * getComposerDraftJson 等）随新 jest.fn 复位。
 */
function installFakeServices(): void {
    resetFakeServices();
    // 会话读口已收敛：单查 queryById（错误通道迁移后走 Result；草稿水合经它读 composerDraftJson），
    // 落库写 updateByParams({id, composerDraftJson})（旧 get / getComposerDraftJson / setComposerDraftJson 已退役）。
    mockSessionsDeps.queryById = jest.fn(async () => ({ok: true as const, value: {id: 's1', projectId: 'p1', composerDraftJson: null}}));
    mockSessionsDeps.updateByParams = jest.fn(async () => ({ok: true as const, value: {id: 's1'}}));
    mockStreamUnitManager.startRun = jest.fn(async () => ({ok: true}));
    mockStreamUnitManager.stop = jest.fn();
    // 对象装配改道（原「真类 + 字面量假 deps」直构）：薄委托行改零参真类实例，假件逐名
    // 填槽——类内取值属性调用时经 fakeGet 现取；chatRepository 走登记行真类（核心 ChatParts/
    // 扫描零件 jest 可加载），其 agentRegistry 依赖按调用面在核心登记表给最小 stub。
    fakeServices('sessions', mockSessionsDeps as never);
    fakeServices('state', {} as never);
    fakeServices('agentRegistry', {} as never);
    fakeServices('coreProviders', {} as never);
    fakeServices('models', {} as never);
    fakeServices('messages', {} as never);
    fakeServices('compactionRepository', {runManualCompaction: async () => ({kind: 'completed', value: {ok: true}}), cancelManualCompaction: () => undefined} as never);
    fakeServices('mcpService', {connectUnconnected: async () => undefined} as never);
    fakeServices('sessionStreamUnitManager', mockStreamUnitManager as never);
    fakeServices('preferences', {getLlmStreamEnabled: async () => ({ok: true as const, value: true})} as never);
    fakeServices('compactionConditionsRepository', {} as never);
    fakeServices('uiPrefRepository', {} as never);
    fakeServices('chatSessionsApi', new SessionsApi());
    // chatMessages 行 deps = messages/compactionRepository/manualCompaction/mcpService/
    // sessionStreamUnitManager（abortRegistry 随登记表收核心撤除）。
    fakeServices('chatMessages', new MessagesService());
    fakeServices('chatConfig', new ChatConfigService());
    fakeServices('projectComposerStatus', {forSession: jest.fn(async () => [])});
    // chat 槽（service-rules 新行）：真类 + 真 chatRepository 行（resolveSessionAgentMeta 的
    // agentRegistry 依赖按调用面在核心登记表给最小 stub）。
    fakeServices('chatRepository', new (require('../src/lib/repository/chat/impl/chat.repository').ChatRepository)());
    fakeServices('chat', new (require('../src/lib/service/chat/impl/chat.service').DefaultChatService)());
    // 树内批注草稿改经登记表取件（Container.get('annotateDraft')）：impl 改类（§五 5.5）后
    // 零参直构，annotateDraftRepository 缝 = 登记行真仓储（core annotateDraft 常驻行同源装配）。
    fakeServices('annotateDraftRepository', new (require('../src/lib/repository/annotate-draft/impl/annotate-draft.repository').AnnotateDraftRepository)());
    fakeServices('annotateDraft', new (require('../src/lib/service/chat/impl/annotate-draft.service').AnnotateDraftService)());
    // chatRepository 行的 agentRegistry 触点（核心登记表，CoreServices 模块未 mock，register 即生效）。
    (require('@novel-master/core/registry').CoreServices as unknown as {register(name: string, value: unknown): void}).register('agentRegistry', {resolveSessionAgentMeta: async () => ({ok: true as const, value: {source: 'none' as const, agentName: '', modelLabel: '', hasDedicatedModel: false, modelSource: 'agent-pin' as const}})});
}

const tokens = {
    ...Tokens.forMode('light'),
    background: '#000',
    surface: '#111',
    surfaceElevated: '#111',
    border: '#222',
    borderLight: '#222',
    text: '#fff',
    textSecondary: '#ccc',
    textTertiary: '#777',
    primary: '#08f',
    danger: '#f00',
    bgSecondary: '#222',
    headerBackground: '#111',
    tabBarBackground: '#111',
    tabBarActive: '#08f',
    tabBarInactive: '#666',
    overlay: 'rgba(0,0,0,0.5)',
    success: '#0a0',
    warning: '#fa0',
};

let mockConversationPanel: 'chat' | 'workspace' = 'chat';
// 按用例可变的 sessionId（跨会话重挂回归锁）：默认 's1'，用例内切 's2' 模拟换会话。
let mockSessionId: string | null = 's1';
// 按用例可变的 ctx 覆盖面（发送分支用例置 hasWorkspaceModel 等；beforeEach 清空）。
let mockContextOverrides: Record<string, unknown> = {};
const mockSetConversationPanel = jest.fn((panel: 'chat' | 'workspace') => {
    mockConversationPanel = panel;
});
// 按用例可变的 agentMeta（au/B-1 断言面）：默认正常 session meta，
// 未加载窗口用例置 undefined、已删待重选用例置 source='none'。
let mockAgentMeta:
    | {
            source: 'session' | 'none';
            agentId: string | undefined;
            agentName: string;
            hasDedicatedModel: boolean;
            modelLabel: string;
            tokenLabel: string;
            modelSource: 'agent-pin' | 'session';
        }
    | undefined = {
    source: 'session',
    agentId: 'a1',
    agentName: 'A',
    hasDedicatedModel: false,
    modelLabel: 'Model',
    tokenLabel: '',
    modelSource: 'session',
};

// agent picker 开关记录（au/B-1 断言面）：模块级 mock，跨渲染可断言。
const mockSetAgentPickerOpen = jest.fn();

function makeMockContext(
    workspaceVfsRef: React.RefObject<VfsFileManagerHandle | null>,
) {
    return {
        projectId: 'p1',
        sessionId: mockSessionId,
        conversationPanel: mockConversationPanel,
        setConversationPanel: mockSetConversationPanel,
        chatSubview: 'conversation' as const,
        setChatSubview: jest.fn(),
        agentMeta: mockAgentMeta,
        uiRunning: false,
        agentActive: false,
        activeRunId: null,
        streamTailGenerating: false,
        streamingText: '',
        streamingThinking: '',
        unitView: null,
        streamingRows: [],
        streamRowIds: new Map(),
        streamMetricsLastRun: null,
        streamMetricsAccRef: {current: null},
        onStreamReset: jest.fn(),
        chatMessages: [],
        hasMoreMessages: false,
        loadingMoreMessages: false,
        onMessagesChanged: jest.fn(),
        canResumeWithoutInput: false,
        lastMessageIsPlainUserText: false,
        vfs: {} as any,
        sessionWorktree: {} as any,
        vfsRefreshKey: 0,
        hasWorkspaceModel: false,
        bumpWorktreeUiToken: jest.fn(),
        chatScrollKey: 'p1:s1',
        restoredTranscriptScroll: undefined,
        defaultChatScrollToBottom: true,
        onChatScrollSnapshot: jest.fn(),
        sessionDrawerOpen: false,
        setSessionDrawerOpen: jest.fn(),
        modelPickerOpen: false,
        setModelPickerOpen: jest.fn(),
        agentPickerOpen: false,
        setAgentPickerOpen: mockSetAgentPickerOpen,
        messageEditPrompt: undefined,
        setMessageEditPrompt: jest.fn(),
        chatRichTextEnabled: false,
        richRenderEpoch: 0,
        webMenuCloseSignal: 0,
        webMenuOpen: false,
        setWebMenuOpen: jest.fn(),
        beginUiRun: jest.fn(),
        abortUiRun: jest.fn(),
        onLoadOlderMessages: jest.fn(),
        onOpenFileEditor: jest.fn(),
        onNeedModel: jest.fn(),
        onRefreshChatMeta: jest.fn(),
        transcriptWebRef: {current: null},
        workspaceVfsRef,
        scope: {
            sessionRenamePrompt: undefined,
            setSessionRenamePrompt: jest.fn(),
            refreshChatTokenLabel: jest.fn(),
            reloadLists: jest.fn(async () => undefined),
            openSessionFilePreview: jest.fn(),
            openChatLink: jest.fn(),
            openSubagentSession: jest.fn(),
            openSkillDetail: jest.fn(),
        },
        messages: {hydrateFromSessionCache: jest.fn()},
        resetStreamingDisplay: jest.fn(),
        navigation: {} as any,
        showToast: jest.fn(),
        runtime: {sessionStreamUnitManager: {}} as any,
        setCurrentSession: jest.fn(async () => undefined),
        closeMessageMenu: jest.fn(),
        ...mockContextOverrides,
    };
}

jest.mock('@/components/chat/ChatTabProvider', () => ({
    useChatTabContext: jest.fn(),
}));

jest.mock('@/lib/hooks/chat/useChatTabController', () => ({
    useChatTabController: () => ({
        onWebMenuOpenChange: jest.fn(),
        onWebMessageMenuAction: jest.fn(),
        handleSaveMessageEdit: jest.fn(async () => undefined),
        confirmBatchDeleteSessions: jest.fn(),
        handleCompactSession: jest.fn(),
        onNavigateRealPrompt: jest.fn(),
        handleCapturePromptFileBlock: jest.fn(),
    }),
}));

jest.mock('@/components/chat/ChatTabNavigationProvider', () => ({
    useChatTabWorkspaceBackState: () => jest.fn(),
}));

import {useChatTabContext} from '@/components/chat/ChatTabProvider';

const mockUseChatTabContext = useChatTabContext as jest.MockedFunction<
    typeof useChatTabContext
>;

function flushPromises(): Promise<void> {
    return new Promise(resolve => setImmediate(resolve));
}

beforeEach(() => {
    installFakeServices();
    ChatComposerDraft.clear('s1');
    mockVfsLifecycle.length = 0;
    mockSessionId = 's1';
    mockWebViewPropsList.length = 0;
    mockWebViewLifecycle.length = 0;
    mockComposerPropsList.length = 0;
    mockComposerSetText.mockClear();
    mockContextOverrides = {};
});

/** 取最近一次渲染时统一宿主收到的 props（viewState 断言面）。 */
function lastWebViewProps(): Record<string, unknown> {
    const last = mockWebViewPropsList[mockWebViewPropsList.length - 1];
    if (last == null) {
        throw new Error('ChatConversationWebView 未渲染');
    }
    return last;
}

/** 取最近一次渲染时原生 dock 收到的 props（Step 5 接线断言面）。 */
function lastComposerProps(): Record<string, unknown> {
    const last = mockComposerPropsList[mockComposerPropsList.length - 1];
    if (last == null) {
        throw new Error('NativeChatComposer 未渲染');
    }
    return last;
}

function TestHost() {
    const workspaceVfsRef = useRef<VfsFileManagerHandle>(null);
    mockUseChatTabContext.mockReturnValue(
        makeMockContext(workspaceVfsRef) as unknown as ReturnType<typeof useChatTabContext>,
    );
    return <ChatConversationPanel tokens={tokens} />;
}

describe('ChatConversationPanel workspace reload', () => {
    let tree: TestRenderer.ReactTestRenderer | undefined;

    beforeEach(() => {
        mockReload.mockClear();
        mockConversationPanel = 'chat';
    });

    afterEach(() => {
        if (tree != null) {
            act(() => {
                tree!.unmount();
            });
        }
        tree = undefined;
    });

    it('切入 workspace 时调用 VfsFileManager.reload()', async () => {
        mockConversationPanel = 'workspace';
        await act(async () => {
            tree = TestRenderer.create(<TestHost />);
            await flushPromises();
        });

        expect(mockReload).toHaveBeenCalled();
    });

    it('chat → workspace 切换时再次 reload()', async () => {
        mockConversationPanel = 'chat';
        await act(async () => {
            tree = TestRenderer.create(<TestHost />);
            await flushPromises();
        });
        mockReload.mockClear();

        mockConversationPanel = 'workspace';
        await act(async () => {
            tree!.update(<TestHost />);
            await flushPromises();
        });

        expect(mockReload).toHaveBeenCalled();
    });
});

// ── 工作区面板跨会话重挂（workspace-stale-on-session-switch 回归锁）─────────
//
// SPA 化（会话列表进同一 WebView 文档）后外层不再随会话强制重挂，VfsFileManager
// 的挂载 key 必须自带 sessionId：浏览位置（currentPath）等面板状态属会话，跨会话
// 复用旧实例会拿新会话 VFS list 旧目录 → 切会话误弹「文件不存在或已被删除」。
// v1.5.30 引入；10-02 的修复曾因未合入 main 丢失（v1.5.30~33 连续带病），
// 此为重做后的回归锁——拔牙验证过：key 去掉 sessionId 即首条用例红。

describe('ChatConversationPanel · 流式投影接线（T-SP28）', () => {
    let tree: TestRenderer.ReactTestRenderer | undefined;

    afterEach(() => {
        if (tree != null) {
            act(() => {
                tree!.unmount();
            });
        }
        tree = undefined;
    });

    it('streamingRows/streamRowIds 原样透传给宿主，旧 toolInvoking prop 不再传', async () => {
        const streamingRows = [
            {
                streamId: 'st:1',
                status: 'streaming' as const,
                text: '流式中',
                thinking: '',
                tools: [],
                messageId: null,
            },
        ];
        const streamRowIds = new Map([['db-1', 'st:1']]);
        mockContextOverrides.streamingRows = streamingRows;
        mockContextOverrides.streamRowIds = streamRowIds;

        await act(async () => {
            tree = TestRenderer.create(<TestHost />);
            await flushPromises();
        });

        const props = lastWebViewProps();
        expect(props.streamingRows).toBe(streamingRows);
        expect(props.streamRowIds).toBe(streamRowIds);
        expect(props).not.toHaveProperty('toolInvoking');
    });

    // T-SP28 的另一半：中断注入 hook 已在 Step 8 整文件删除（C15），这里用源码
    // 扫描锁住两个屏幕不再 import/调用旧合成提交通道。
    it('T-SP28: 面板与子会话屏不再引用 useInterruptedPartialCommit', () => {
        for (const rel of [
            '../src/components/chat/ChatConversationPanel.tsx',
            '../src/screens/chat/SubagentSessionScreen.tsx',
        ]) {
            const source = readFileSync(join(__dirname, rel), 'utf8');
            expect(source).not.toContain('useInterruptedPartialCommit');
        }
    });
});

describe('ChatConversationPanel 工作区面板跨会话重挂', () => {
    let tree: TestRenderer.ReactTestRenderer | undefined;

    beforeEach(() => {
        mockConversationPanel = 'workspace';
    });

    afterEach(() => {
        if (tree != null) {
            act(() => {
                tree!.unmount();
            });
        }
        tree = undefined;
    });

    it('sessionId 变化时 VfsFileManager 整实例重挂（mount→unmount→mount）', async () => {
        mockSessionId = 's1';
        await act(async () => {
            tree = TestRenderer.create(<TestHost />);
            await flushPromises();
        });
        expect(mockVfsLifecycle).toEqual(['mount']);

        mockSessionId = 's2';
        await act(async () => {
            tree!.update(<TestHost />);
            await flushPromises();
        });
        expect(mockVfsLifecycle).toEqual(['mount', 'unmount', 'mount']);
    });

    it('同一会话内重渲染（chat ↔ workspace 切换）不重挂', async () => {
        mockSessionId = 's1';
        await act(async () => {
            tree = TestRenderer.create(<TestHost />);
            await flushPromises();
        });
        expect(mockVfsLifecycle).toEqual(['mount']);

        mockConversationPanel = 'chat';
        await act(async () => {
            tree!.update(<TestHost />);
            await flushPromises();
        });
        mockConversationPanel = 'workspace';
        await act(async () => {
            tree!.update(<TestHost />);
            await flushPromises();
        });
        expect(mockVfsLifecycle).toEqual(['mount']);
    });
});

// ── 顶栏 agent 卡三态分流（cr-fix-spec 条目 4 / 11，au/B-1）───────────────
//
// agentMeta 拆分后的三态口径：undefined（未加载）→ 锁定，弹「加载中」提示、
// 不开 picker；source='none'（已删待重选）→ 弹重选 toast 并正常开 picker；
// source='session' → 直接开 picker（既有行为，见下方默认态用例组不重复覆盖）。
describe('ChatConversationPanel 顶栏 agent 卡分流（au/B-1 / au/G-4）', () => {
    let tree: TestRenderer.ReactTestRenderer | undefined;

    beforeEach(() => {
        mockShowToast.mockClear();
        mockSetAgentPickerOpen.mockClear();
        mockConversationPanel = 'chat';
        mockAgentMeta = {
            source: 'session',
            agentId: 'a1',
            agentName: 'A',
            hasDedicatedModel: false,
            modelLabel: 'Model',
            tokenLabel: '',
            modelSource: 'session',
        };
    });

    afterEach(() => {
        if (tree != null) {
            act(() => {
                tree!.unmount();
            });
        }
        tree = undefined;
    });

    it('验收a（条目4/11）：none 态点 agent 卡直接打开 picker，不弹重选 toast', async () => {
        // loadChatAgentMeta 在 AgentRunResolveError 时归一落位的 none meta
        mockAgentMeta = {
            source: 'none',
            agentId: undefined,
            agentName: '未配置 Agent',
            hasDedicatedModel: false,
            modelLabel: '—',
            tokenLabel: '',
            modelSource: 'session',
        };
        await act(async () => {
            tree = TestRenderer.create(<TestHost />);
            await flushPromises();
        });
        await act(async () => {
            tree!.root.findByProps({testID: 'chat-meta-agent-card'}).props.onPress();
        });
        // badge 已提示已删，点击只开 picker、不弹「请重新选择」toast
        expect(mockShowToast).not.toHaveBeenCalled();
        expect(mockSetAgentPickerOpen).toHaveBeenCalledWith(true);
    });

    it('验收b（条目4/11）：meta 未加载（undefined）点 agent 卡不开 picker，弹加载中提示', async () => {
        // EMPTY→loaded 在途窗口：agentMeta 为 undefined（不再有 source:'none' 占位）
        mockAgentMeta = undefined;
        await act(async () => {
            tree = TestRenderer.create(<TestHost />);
            await flushPromises();
        });
        await act(async () => {
            tree!.root.findByProps({testID: 'chat-meta-agent-card'}).props.onPress();
        });
        // 未加载锁：只提示加载中，绝不开 picker、绝不出「已删」语义
        expect(mockShowToast).toHaveBeenCalledWith('智能体信息加载中，请稍候再试');
        expect(mockShowToast).not.toHaveBeenCalledWith(
            '智能体已被删除，请重新选择',
        );
        expect(mockSetAgentPickerOpen).not.toHaveBeenCalled();
    });
});

// ── 切会话 key 重挂（回滚 SPA 化的核心命题）──────────────────────────────
//
// 面板不再有 chatSubview / sessionList / viewState 这些列表域 props，也不再有
// sessionBatch / onOpenConversation（会话列表与 ⋮ 菜单整体回迁 ChatSessionListPanel）。
// 切会话改为 `<ChatConversationWebView key={chatScrollKey}>` 销毁重建——文档内状态
// 天然归零，不再需要宿主侧手动清场。
describe('ChatConversationPanel · 切会话 key 重挂', () => {
    let tree: TestRenderer.ReactTestRenderer | undefined;

    /** chatScrollKey 由用例驱动（默认 'p1:s1'，切到 'p1:s2' 模拟换会话）。 */
    let mockChatScrollKey: string | null = 'p1:s1';

    function ScrollKeyTestHost() {
        const workspaceVfsRef = useRef<VfsFileManagerHandle>(null);
        const ctx = makeMockContext(workspaceVfsRef) as unknown as Record<
            string,
            unknown
        >;
        ctx.chatScrollKey = mockChatScrollKey;
        mockUseChatTabContext.mockReturnValue(
            ctx as unknown as ReturnType<typeof useChatTabContext>,
        );
        return <ChatConversationPanel tokens={tokens} />;
    }

    beforeEach(() => {
        mockChatScrollKey = 'p1:s1';
        mockConversationPanel = 'chat';
    });

    afterEach(() => {
        if (tree != null) {
            act(() => {
                tree!.unmount();
            });
        }
        tree = undefined;
    });

    it('chatScrollKey 变化 → ChatConversationWebView 整实例重挂（mount→unmount→mount）', async () => {
        await act(async () => {
            tree = TestRenderer.create(<ScrollKeyTestHost />);
            await flushPromises();
        });
        expect(mockWebViewLifecycle).toEqual(['mount']);

        mockChatScrollKey = 'p1:s2';
        await act(async () => {
            tree!.update(<ScrollKeyTestHost />);
            await flushPromises();
        });
        // 拔牙验证：key 从 ChatConversationWebView 上摘掉即红（只剩一次 mount）
        expect(mockWebViewLifecycle).toEqual(['mount', 'unmount', 'mount']);
    });

    it('同一会话内重渲染不重挂（key 不变 = 实例恒等）', async () => {
        await act(async () => {
            tree = TestRenderer.create(<ScrollKeyTestHost />);
            await flushPromises();
        });
        expect(mockWebViewLifecycle).toEqual(['mount']);

        mockConversationPanel = 'workspace';
        await act(async () => {
            tree!.update(<ScrollKeyTestHost />);
            await flushPromises();
        });
        mockConversationPanel = 'chat';
        await act(async () => {
            tree!.update(<ScrollKeyTestHost />);
            await flushPromises();
        });
        expect(mockWebViewLifecycle).toEqual(['mount']);
    });

    it('面板 props 面不再有 chatSubview / sessionBatch / onOpenConversation（列表域整体回迁）', async () => {
        // 编译期 + 运行期双锁：TS 侧这些 props 已从 ChatConversationPanelProps
        // 移除（多传一个就红），运行期再钉一次「宿主拿到的 props 里没有它们」。
        await act(async () => {
            tree = TestRenderer.create(<ScrollKeyTestHost />);
            await flushPromises();
        });
        const props = lastWebViewProps();
        expect(props).not.toHaveProperty('chatSubview');
        expect(props).not.toHaveProperty('sessionBatch');
        expect(props).not.toHaveProperty('onOpenConversation');
        // 列表域下发面同样不在了
        expect(props).not.toHaveProperty('view');
        expect(props).not.toHaveProperty('sessionList');
        expect(props).not.toHaveProperty('onListAction');
    });

    it('composer 域 props 不再下发宿主（D4b 剥离；dock 由 Step 5 原生 composer 承接）', async () => {
        // 反面锁：面板保留 controller，但其 composer 域产出不经 props 进转录宿主——
        // 宿主 props 面一旦回潮即红。
        await act(async () => {
            tree = TestRenderer.create(<ScrollKeyTestHost />);
            await flushPromises();
        });
        const props = lastWebViewProps();
        for (const retired of [
            'composerText',
            'composerCursor',
            'onComposerChangeText',
            'onComposerSelectionChange',
            'composerInputDisabled',
            'composerHasModel',
            'composerSendDisabled',
            'composerRunning',
            'composerError',
            'composerFullscreenEnabled',
            'composerPlaceholder',
            'composerChips',
            'composerKeyboardUp',
            'composerTypeahead',
            'safeAreaBottom',
            'onDockAction',
        ]) {
            expect(props).not.toHaveProperty(retired);
        }
        // dock 占位已被原生 composer 替换（Step 5）
        expect(() =>
            tree!.root.findByProps({testID: 'chat-dock-placeholder'}),
        ).toThrow();
        expect(lastComposerProps()).toBeDefined();
    });
});

// ── 原生 dock 接线（composer-native-2026-10 Step 5 · 变更点 #6/#14/D8）───────
//
// 面板把 controller 真源拆字段直连 <NativeChatComposer>。断言面：
// - props 面回归锁（hasModel/canSend/error/chipLabels/keyboardUp/
//   safeAreaBottom/fullscreenEnabled/theme 9 键逐项对照 controller 真源）；
// - dock 上行转发 controller（needModel / send 分支）；
// - 命令式写入通道（M7）落 ref.setText（发送清空 / 草稿水化）；
// - 恢复链并行（D8）：草稿水化不等转录 webview 的 ready 握手——本文件的
//   webview mock 从不触发 onReady，composer 链照常水化即并行成立的直接证据。
describe('ChatConversationPanel · 原生 dock 接线（Step 5）', () => {
    let tree: TestRenderer.ReactTestRenderer | undefined;

    afterEach(() => {
        if (tree != null) {
            act(() => {
                tree!.unmount();
            });
        }
        tree = undefined;
    });

    it('NativeChatComposer 渲染并收到 controller 派生的关键 props', async () => {
        await act(async () => {
            tree = TestRenderer.create(<TestHost />);
            await flushPromises();
        });
        const props = lastComposerProps();
        // 默认 ctx：无模型 → hasModel false、inputDisabled true、canSend false
        expect(props.hasModel).toBe(false);
        expect(props.disabled).toBe(true);
        expect(props.inputDisabled).toBe(true);
        expect(props.canSend).toBe(false);
        expect(props.running).toBe(false);
        expect(props.uiRunning).toBe(false);
        expect(props.error).toBeUndefined();
        expect(props.chipLabels).toEqual([]);
        expect(props.keyboardUp).toBe(false);
        // insets mock bottom=0 → safeAreaBottom 0；TestHost 未注入 ⛶ 回调 → 不可用
        expect(props.safeAreaBottom).toBe(0);
        expect(props.fullscreenEnabled).toBe(false);
        // theme 9 键与转录文档同源（hostThemeFromTokens 映射）
        expect(props.theme).toEqual({
            background: '#000',
            text: '#fff',
            textSecondary: '#ccc',
            primary: '#08f',
            primaryMuted: '#08f22',
            selection: '#08f55',
            danger: '#f55',
            surface: '#111',
            borderLight: '#222',
        });
    });

    it('onDockAction 转发 controller：needModel 落 ctx.onNeedModel', async () => {
        const onNeedModel = jest.fn();
        mockContextOverrides.onNeedModel = onNeedModel;
        await act(async () => {
            tree = TestRenderer.create(<TestHost />);
            await flushPromises();
        });

        await act(async () => {
            (lastComposerProps().onDockAction as (action: string) => unknown)('needModel');
        });

        expect(onNeedModel).toHaveBeenCalledTimes(1);
    });

    it('onComposerChangeText 直连 controller.onChangeText（打字落草稿 + value 镜像回传）', async () => {
        await act(async () => {
            tree = TestRenderer.create(<TestHost />);
            await flushPromises();
        });

        await act(async () => {
            (lastComposerProps().onComposerChangeText as (text: string) => void)('hello');
        });

        expect(ChatComposerDraft.readState('s1').text).toBe('hello');
        expect(lastComposerProps().value).toBe('hello');
    });

    it('发送分支走 controller：受理后经 M7 通道清空输入框与草稿', async () => {
        const onNeedModel = jest.fn();
        mockContextOverrides.onNeedModel = onNeedModel;
        mockContextOverrides.hasWorkspaceModel = true;
        // startRun mock 受理即回调 onUserMessageAppended（真机上是 append 落库后）
        const startRun = jest.fn(async (...args: unknown[]) => {
            (
                args[3] as {onUserMessageAppended?: () => void}
            ).onUserMessageAppended?.();
            return {ok: true};
        });
        mockStreamUnitManager.startRun = startRun;

        await act(async () => {
            tree = TestRenderer.create(<TestHost />);
            await flushPromises();
        });

        await act(async () => {
            (lastComposerProps().onComposerChangeText as (text: string) => void)('你好');
        });
        // 有正文 → 发送钮可用（canSend = !sendDisabled，resolveComposerSendIntent 语义）
        expect(lastComposerProps().canSend).toBe(true);

        await act(async () => {
            await (lastComposerProps().onDockAction as (action: string) => unknown)('send');
            await flushPromises();
        });

        expect(startRun).toHaveBeenCalledTimes(1);
        expect(onNeedModel).not.toHaveBeenCalled();
        // 清空走 M7 命令式通道（clearComposerNow → ref.setText('', 0)）；面板
        // 回调恒三参透传（D4），未给 ranges 时第三参为 undefined。
        expect(mockComposerSetText).toHaveBeenCalledWith('', 0, undefined);
        expect(ChatComposerDraft.readState('s1').text).toBe('');
    });

    it('chipLabels 由状态条附件经 core AttachmentChip.fromAttachment + coreT 派生', async () => {
        await act(async () => {
            tree = TestRenderer.create(<TestHost />);
            await flushPromises();
        });

        const attachment = {
            id: 'c1',
            source: 'workplace',
            action: 'read',
            label: '工作区文件',
        } as never;
        await act(async () => {
            ChatComposerDraft.applyComposerStatusAttachmentsReplace({
                sessionId: 's1',
                attachments: [attachment],
                // annotateDraftRepository 缝随装配改道取登记行真仓储（原核心静态单例随
                // 「不许模块级导出实例」退役；union 芯片合并行为同源不变）。
                annotateDraft: require('../test-utils/fake-services').fakeGet('annotateDraftRepository'),
            });
            await flushPromises();
        });

        expect(lastComposerProps().chipLabels).toEqual([
            chipText(AttachmentChip.fromAttachment(attachment)),
        ]);
    });

    it('恢复链并行（D8）：草稿水化经 ref.setText 进框，不等转录 webview ready', async () => {
        // DB 侧预置草稿：水化链经 queryById 读 composerDraftJson，再经 syncFromDraft → 命令式通道进框。
        // 本文件的 ChatConversationWebView mock 从不触发 onReady（webview 链永未
        // ready），composer 链照常完成水化——两链并行、无握手依赖的直接证据。
        mockSessionsDeps.queryById = jest.fn(async () => ({
            ok: true as const,
            value: {
                id: 's1',
                projectId: 'p1',
                composerDraftJson: ComposerDraftSchema.serializeJson({text: '草稿正文', attachments: []}),
            },
        }));

        await act(async () => {
            tree = TestRenderer.create(<TestHost />);
            await flushPromises();
        });

        expect(mockComposerSetText).toHaveBeenCalledTimes(1);
        // D4 三参：无 ranges 的草稿经兜底扫描得到 `[]`，第三参必须是这份数组
        // （不是 undefined——undefined 会让组件走 remap 旧路径）。
        expect(mockComposerSetText).toHaveBeenCalledWith('草稿正文', undefined, []);
        // value 镜像同步（面板声明式面也拿到草稿明文）
        expect(lastComposerProps().value).toBe('草稿正文');
    });

    it('T-CA6 水化三参：带持久化 tokenRanges 的草稿 → setText 第三参为持久化值', async () => {
        // 真实下发路径断言（R2 P0-2）：面板 → controller.syncFromDraft → 面板
        // setComposerText → composerRef.setText。controller spy 注入自己的 spy 会
        // 绕过面板箭头、抓不到丢参缺陷，所以必须在这里断言。
        mockSessionsDeps.queryById = jest.fn(async () => ({
            ok: true as const,
            value: {
                id: 's1',
                projectId: 'p1',
                composerDraftJson: ComposerDraftSchema.serializeJson({
                    text: '$技能$尾追',
                    attachments: [],
                    tokenRanges: [{start: 0, end: 4}],
                }),
            },
        }));

        await act(async () => {
            tree = TestRenderer.create(<TestHost />);
            await flushPromises();
        });

        expect(mockComposerSetText).toHaveBeenCalledTimes(1);
        expect(mockComposerSetText).toHaveBeenCalledWith('$技能$尾追', undefined, [
            {start: 0, end: 4},
        ]);
        // 确认态同样进 prop 面（composer 的 tokenRanges = 持久化值，不是兜底扫描
        // 出来的结果——尾追不升格）。
        expect(lastComposerProps().tokenRanges).toEqual([{start: 0, end: 4}]);
    });

    it('F-A5 自愈：持久化旧格式区间（`$技能尾追` + [{0,3}]）→ 丢弃并写回 []', async () => {
        // 草稿落库口已收敛 updateByParams({id, composerDraftJson})：写回记录打在它身上。
        const draftWrite = jest.fn(async () => ({ok: true as const, value: {id: 's1'}}));
        mockSessionsDeps.updateByParams = draftWrite;
        mockSessionsDeps.queryById = jest.fn(async () => ({
            ok: true as const,
            value: {
                id: 's1',
                projectId: 'p1',
                composerDraftJson: ComposerDraftSchema.serializeJson({
                    text: '$技能尾追',
                    attachments: [],
                    tokenRanges: [{start: 0, end: 3}],
                }),
            },
        }));

        await act(async () => {
            tree = TestRenderer.create(<TestHost />);
            await flushPromises();
        });

        // 首帧就下发过滤后的空区间（不是 [{0,3}] 那枚错区间）
        expect(mockComposerSetText).toHaveBeenCalledWith(
            '$技能尾追',
            undefined,
            [],
        );
        expect(lastComposerProps().tokenRanges).toEqual([]);
        // 并且过滤结果写回草稿，坏区间不会在 store 里永久循环
        const lastCall = draftWrite.mock.calls.at(-1) as unknown[] | undefined;
        const writtenJson = (lastCall?.[0] as {composerDraftJson?: string | null} | undefined)
            ?.composerDraftJson;
        expect(writtenJson).toBeTruthy();
        expect(JSON.parse(writtenJson as string).tokenRanges).toEqual([]);
    });
});
