import React from 'react';
import {StyleSheet, View} from 'react-native';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {SimpleEventBus} from '@novel-master/core/common';
import {
    EVENT_AGENT_RUN_FINISHED,
    EVENT_AGENT_RUN_STARTED,
    EVENT_AGENT_STREAM_TEXT_DELTA,
} from '@novel-master/core/model/events';
import {SessionStreamUnitManager} from '../src/lib/service/chat/impl/session-stream-unit-manager.service';
import {AgentFinishedNotification} from '../src/lib/manager/agent-finished-notification.manager';
import {coreT} from '../src/lib/utils/i18n/core';
import {SessionsApi} from '../src/lib/service/chat/impl/sessions-api.service';
import {DefaultChatService} from '../src/lib/service/chat/impl/chat.service';
import {ChatRepository} from '../src/lib/repository/chat/impl/chat.repository';
import {AnnotateDraftService} from '../src/lib/service/chat/impl/annotate-draft.service';
// 对象装配改道（原核心包出口单例 annotateDraftService 随「两端不引核心包实例」退役）：
// 仓储槽给核心登记表 annotateDraft 常驻行实例（状态真源不变）。
import {CoreServices} from '@novel-master/core/registry';
import {SessionViewCache} from '../src/lib/logic/chat/chat-session-view-cache';
import {ChatConversationBridge} from '../src/lib/hooks/chat/ChatConversationBridge'
import {makeTranscriptReadyPayload} from '../test-utils/transcript-ready';
import {
    clearMockWebViewPostMessages,
    mockWebViewPostMessages,
} from '../test-utils/react-native-webview-mock';
import {openPopoverMenu} from './helpers/ui-test-utils';

// 消息体需带 content.blocks，deriveComposerSendState 会读 message.content.blocks。
const mockTailMessage = {
    id: 'm2',
    seq: 2,
    role: 'assistant',
    content: {blocks: [{type: 'text', text: 'hi'}]},
};
const mockOlderMessage = {
    id: 'm1',
    seq: 1,
    role: 'user',
    content: {blocks: [{type: 'text', text: 'old'}]},
};
const mockLoadTail = jest.fn(async (..._args: unknown[]) => [mockTailMessage]);
const mockLoadPage = jest.fn(async (..._args: unknown[]) => [mockOlderMessage]);
/**
 * BottomSheetMenu 的 props 收集（会话抽屉用；会话行菜单已换 SessionRowMenu）。
 * 用数组而非「最后一个」是因为渲染顺序会变。
 */
let mockBottomSheetPropsList: any[] = [];

/** 会话行尾菜单（SessionRowMenu）的 props 捕获（按 sessionId 认领）。 */
let mockSessionRowMenuPropsList: any[] = [];

/** TextInputDialog 的 props 捕获（重命名会话弹窗的观察面）。 */
let mockTextInputProps: any = null;

/** ConfirmDialog 的 props 捕获（删除确认弹窗的观察面）。 */
let mockConfirmProps: any = null;

/** ChatSubrow 的 props 捕获（新建会话按钮的观察面）。 */
let mockChatSubrowProps: any = null;

/** toast 通道捕获（Provider 经 lib/toast/toast-context、对话面板经 ToastHost 壳）。 */
let mockShowToast: any;

/**
 * 对话面的消息面观察点（Step 8 迁居）。
 *
 * 原来这里挂一个 mock `MessageList` 捕获它的 props，用 `streamingText` /
 * `messages` 两个字段当观察口。legacy 转录引擎退役后 `MessageList` 没了，
 * 观察口改挂在**真**统一宿主 `ChatConversationWebView` 上——它本来就是这屏
 * 转录 + dock 的唯一宿主，props 直接就是 Provider 交出来的消息面，读它比读
 * 一个被 mock 出来的中间组件更贴近真实链路。
 */
function conversationMessages(
    root: TestRenderer.ReactTestInstance,
): readonly unknown[] {
    return root.findByType(
        require('../src/components/chat/ChatConversationWebView')
            .ChatConversationWebView as React.ComponentType<{messages: unknown[]}>,
    ).props.messages;
}

/**
 * 「加载更早消息」入口（Step 8 迁居）。
 *
 * 原来是一个 RN `Pressable`（legacy `MessageList` 的 `listHeaderComponent`）。
 * 统一宿主里这个入口在转录文档顶部，web 侧点它派一条 `loadOlder` 上行
 * （v:1 信封），宿主转交 `onLoadOlder` —— 落点还是同一个 Provider 回调，
 * 断的仍是被调到了没有，变的只是从「按 RN 按钮」变成「按 web 上行」。
 */
async function requestLoadOlder(
    root: TestRenderer.ReactTestInstance,
): Promise<void> {
    const webView = root.findByType(
        require('react-native-webview').default as React.ComponentType<{
            onMessage?: (event: {nativeEvent: {data: string}}) => void;
        }>,
    );
    await act(async () => {
        webView.props.onMessage?.({
            nativeEvent: {
                data: JSON.stringify({v: 1, type: 'loadOlder', payload: {}}),
            },
        });
    });
}

const mockRunAgentTurn = jest.fn(
    () => new Promise(() => undefined) as Promise<unknown>,
);

// 错误通道迁移二期后 projects.get / sessions.* 走 Result（hook 侧 `!ok` 即 throw）。
const mockRuntime: any = {
    projects: {
        list: jest.fn(async () => [{id: 'p1', name: 'P1'}]),
        get: jest.fn(async () => ({ok: true, value: {id: 'p1', name: 'P1'}})),
        create: jest.fn(),
        rename: jest.fn(),
        delete: jest.fn(),
    },
    sessions: {
        listByProject: jest.fn(async () => ({
            ok: true,
            value: [{id: 's1', title: 'S1', updatedAtMs: 1}],
        })),
        create: jest.fn(async () => ({
            ok: true as const,
            value: {id: 's-new', title: '新建会话', updatedAtMs: 8},
        })),
        rename: jest.fn(async () => ({
            ok: true as const,
            value: {id: 's1', title: 'S1', updatedAtMs: 1},
        })),
        copy: jest.fn(async () => ({
            ok: true as const,
            value: {id: 's1-copy', title: 'S1 copy', updatedAtMs: 9},
        })),
        delete: jest.fn(async () => ({ok: true as const, value: undefined})),
        purgeDeleted: jest.fn(async () => ({ok: true as const, value: 0})),
        resumeCopies: jest.fn(async () => ({ok: true as const, value: 0})),
        // composer controller 的草稿水化 / 落库窄口（webview 分支会真挂 controller）。
        get: jest.fn(async () => ({
            ok: true,
            value: {id: 's1', projectId: 'p1'},
        })),
        getComposerDraftJson: jest.fn(async () => ({ok: true, value: null})),
        setComposerDraftJson: jest.fn(async () => ({ok: true, value: true})),
        // SessionService 泛化口（queryById/queryByParams/updateByParams）：SessionsApi 与
        // ChatComposerDraft 经 'sessions' 槽取件调用。queryByParams 桥回 listByProject；
        // updateByParams 回带新标题的会话；queryById 回单个会话（无 composerDraftJson 时草稿按无处理）。
        queryById: jest.fn(async (id: string) => ({ok: true as const, value: {id, title: 'S1', updatedAtMs: 1}})),
        queryByParams: jest.fn(async (params: {projectId: string}) => mockRuntime.sessions.listByProject(params.projectId)),
        updateByParams: jest.fn(async (changes: {id: string; title?: string}) => ({ok: true as const, value: {id: changes.id, title: changes.title ?? 'S1', updatedAtMs: 1}})),
    },
    messages: {
        listBySession: jest.fn(async () => ({kind: 'completed' as const, value: [{id: 'legacy', seq: 999}]})),
        // 消息读窄口（tail 回源 + 分页共用）：queryByParams({sessionId, limit, descending, beforeSeq?})
        // 降序取回（最新在前）、调用方 reverse 成 seq 升序；tail 多取一条（页大小+1）判 hasMore。
        // 默认 tail 回单条、分页回 older-probe，个别用例按 beforeSeq 有无覆盖。
        queryByParams: jest.fn(async (params: {beforeSeq?: number}) => (params.beforeSeq != null
            ? {ok: true as const, value: [{id: 'older-probe', seq: 1, role: 'user' as const, content: {blocks: [{type: 'text' as const, text: 'old'}]}}]}
            : {ok: true as const, value: [mockTailMessage]})),
        hide: jest.fn(),
        show: jest.fn(),
        delete: jest.fn(),
        updateContent: jest.fn(),
    },
    state: {
        getCurrentModelId: jest.fn(async () => 'openai/gpt-4o-mini'),
    },
    eventBus: new SimpleEventBus(),
    // abortRegistry mock：默认无 in-flight run（has=false）。
    abortRegistry: {
        register: jest.fn(),
        abort: jest.fn(),
        unregister: jest.fn(),
        has: jest.fn(() => false),
    },
    streamRegistry: {
        register: jest.fn(),
        reset: jest.fn(),
        append: jest.fn(),
        unregister: jest.fn(),
    },
    workplace: Object.assign(jest.fn(() => ({
        buildListRows: jest.fn(async () => [
            {path: '/', kind: 'dir'},
            {path: '/a.md', kind: 'file'},
        ]),
    })), {forProject: () => ({buildListRows: jest.fn(async () => [])}), forSession: () => ({buildListRows: jest.fn(async () => [])})}),
    // composer controller 的 `$` 技能候选源窄口。
    skills: jest.fn(() => ({effectiveSkills: jest.fn(async () => [])})),
    vfs: jest.fn(() => ({})),
};

// Step 6 平移：harness 直接消费真实 manager（SessionStreamUnitManager），
// 挂到 mockRuntime.sessionStreamUnitManager（与 Provider bootstrap 装配同形）。
let mockHarnessManager: SessionStreamUnitManager | undefined;

function buildHarnessManager(): SessionStreamUnitManager {
    // 对象装配拍板②：manager 七依赖改类内取值属性经登记表现取（构造 params 只剩
    // 可选的持久层/估算器），harness 逐槽给替身；eventBus 等成员仍在 beforeEach
    // 每用例重建，槽值随重建取现值。
    fakeServices('eventBus', mockRuntime.eventBus);
    // runRepository 假件（R14 run 单元服务收核心）：受理门禁放行、写通/中止成员记录器。
    fakeServices('runRepository', {
        canAcceptRun: jest.fn(() => true),
        acceptRun: jest.fn(),
        isRunActive: jest.fn(() => false),
        hydrateRunStates: jest.fn(async () => ({interruptedRows: [], settledRows: []})),
        markRunStarted: jest.fn(),
        recordRunState: jest.fn(),
        writeThroughRunState: jest.fn(),
        flushRunState: jest.fn(),
        settleRunState: jest.fn(),
        forgetRunState: jest.fn(),
        abortRun: jest.fn(async () => undefined),
        writeSessionFinalRate: jest.fn(),
    });
    fakeServices('sessions', mockRuntime.sessions);
    fakeServices('projects', mockRuntime.projects);
    fakeServices('messages', mockRuntime.messages);
    // run 入口住 agentRunManager 行（同层依赖整改②）：manager 经 .run(scope, content,
    // options) 触达——断言面保持打在 mockRunAgentTurn 上。
    fakeServices('agentRunManager', {run: mockRunAgentTurn});
    // 通知与保活走真类实例（生产同款；notifee 经 jest 全局映射走 mock）。
    fakeServices('notifications', new AgentFinishedNotification());
    fakeServices('streamUnitTuning', {yieldQuantum: async () => undefined});
    fakeServices('tokenEstimatorFactory', {createForSession: () => null});
    const manager = new SessionStreamUnitManager();
    // chatSessions / chatMessages 两行的判活与投影口经本槽取 harness manager
    //（与 mockRuntime.sessionStreamUnitManager 同一实例，断言面不变）。
    fakeServices('sessionStreamUnitManager', manager);
    // harness 无持久层：显式放行水合（snapshot 可读）。
    manager.markHydrated();
    return manager;
}

/**
 * Android 返回键 hook 的入参捕获（第二阶段用它驱动「返回列表」）。
 *
 * hook 本体有独立测试（`use-android-chat-back-handler.test.ts`），这里只把它
 * 替成一个「记录 options」的桩：返回键的状态机本轮零改动，需要的只是**一个
 * 能触发 `backFromConversation` 的把手**，好断言切视图后 WebView 实例恒等。
 */
let mockBackHandlerState: any = null;
let mockBackHandlerActions: any = null;
jest.mock('../src/lib/hooks/chat/useAndroidChatBackHandler', () => ({
    useAndroidChatBackHandler: (state: any, actions: any) => {
        mockBackHandlerState = state;
        mockBackHandlerActions = actions;
    },
}));

jest.mock('@react-native-clipboard/clipboard', () => ({
    __esModule: true,
    default: {setString: jest.fn()},
}));

// 真实 useFocusEffect 只在 focus 时调 cb；若每次 render 都调，会与
// refreshChatMeta 每次 setAgentMeta 新对象组成无限重渲染循环，act 永不结束。
// 与 chat-tab-screen-legacy-scroll.test.tsx 保持同一契约：仅在首次 focus 时调一次。
let mockFocusInvoked = false;
jest.mock('@react-navigation/native', () => ({
    createNavigationContainerRef: () => ({
        current: null,
        isReady: () => false,
        navigate: jest.fn(),
    }),
    useFocusEffect: (cb: () => void) => {
        if (!mockFocusInvoked) {
            mockFocusInvoked = true;
            cb();
        }
    },
    useNavigation: () => ({navigate: jest.fn(), setOptions: jest.fn()}),
    useIsFocused: () => true,
}));

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
}));

// paper 的 Menu 自带原生测量与 Modal：换成 visible 时直接渲染子项的简单宿主，与 vfs-row.test 同款。
jest.mock('react-native-paper', () => {
    const actual = jest.requireActual('react-native-paper') as {Menu: {Item: unknown}} & Record<string, unknown>;
    const {View} = require('react-native') as typeof import('react-native');
    const Menu = (props: {visible: boolean; anchor?: React.ReactNode; children?: React.ReactNode; testID?: string}) => (
        <View testID={props.testID}>
            {props.anchor}
            {props.visible ? props.children : null}
        </View>
    );
    Menu.Item = actual.Menu.Item;
    return {...actual, Menu};
});

// 旧 mock 挂在 @novel-master/core barrel（重组后无消费方）；换到 model/chat 后
// 必须透传真实导出——session-stream-unit（StreamTokenAnchor）、
// useAgentStreamMetrics（StreamMetricsLine）、composer-draft（ComposerDraftSchema）
// 都从这里 import，整模块替换会把它们抹成 undefined。
jest.mock('@novel-master/core/model/chat', () => ({
    ...jest.requireActual<Record<string, unknown>>('@novel-master/core/model/chat'),
    TextBlocks: {of: (text: string) => ({blocks: [{type: 'text', text}]})},
}));

// 树内取件全部走登记表（下方 registry mock + fake-services 槽）：RuntimeHolder
// 在被测树里已无消费方（唯一 set 点在 app-entry），测试不再注入运行时。

jest.mock('@/lib/hooks/common/useMobileScope', () => ({
    useMobileScope: () => ({
        projectId: 'p1',
        sessionId: 's1',
        setCurrentProject: jest.fn(async () => undefined),
        setCurrentSession: jest.fn(async () => undefined),
        refreshScope: jest.fn(async () => undefined),
    }),
}));

jest.mock('../src/components/context/HeaderContext', () => ({
    useHeaderContext: () => ({setChat: jest.fn()}),
    // BatchMode（会话批量顶栏/胶囊）经 useStackOverrideSetter 取栈顶栏定制位：桩一个空 setter。
    useStackOverrideSetter: () => () => undefined,
}));

jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: (...args: any[]) => mockShowToast(...args)}),
}));

jest.mock('../src/components/app/novel-master-context', () => ({
    useNovelMaster: () => ({
        appUi: {get: jest.fn(async () => 'false')},
        richRenderEpoch: 0,
    }),
}));

// 片6：provider 的 agentActivity 与富文本偏好改经登记表消费（下方 registry mock
// 接 fake-services 槽）：agentActivity / chatConfig 两槽同语义替身见下方槽登记段。

jest.mock('../src/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#000',
            surfaceElevated: '#111',
            borderLight: '#222',
            textSecondary: '#ccc',
            primary: '#08f',
            text: '#fff',
            textTertiary: '#777',
        },
    }),
}));

// 新 ui 层组件（SessionListPanel / SessionRow / 弹窗族）走 ui/theme 的
// useTheme：与 ThemeProvider mock 同源给真实 light tokens，断言不依赖色值。
jest.mock('../src/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: (
            jest.requireActual('../src/ui/theme/tokens') as {
                lightTheme: Record<string, unknown>;
            }
        ).lightTheme,
    }),
}))

jest.mock('../src/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#000',
            surfaceElevated: '#111',
            borderLight: '#222',
            textSecondary: '#ccc',
            primary: '#08f',
            text: '#fff',
            textTertiary: '#777',
        },
    }),
}));

jest.mock('../src/lib/logic/chat/chat-agent-meta', () => {
    const legacy = {
        // Result 形状（与 scope 消费契约对齐，同 use-chat-tab-scope-forget-session 夹具）：
        // 裸对象会被 !meta.ok 判成加载失败，挂载期多弹一条错误 toast。枚举统一为 'session'。
        loadChatAgentMeta: jest.fn(async () => ({
            ok: true as const,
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
// 树内取用（ChatTabProvider / ChatTabScreen / chat hooks）按槽承接。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

import {fakeServices} from '../test-utils/fake-services';
// 树内批注草稿改经登记表取件（Container.get('annotateDraft')，行体即同一静态单例）：槽给真单例（spec §10.1）。
fakeServices('annotateDraft', require('../src/lib/service/chat/impl/annotate-draft.service').AnnotateDraftService);
fakeServices('chatPromptTokens', {loadResilient: jest.fn(async () => ''), isAgentRunInFlight: jest.fn(() => false)});
fakeServices('promptUpgrade', {cancelDelay: jest.fn(), cancel: jest.fn()});
fakeServices('projectService', {
    list: jest.fn(async () => [{id: 'p1', name: 'P1'}]),
    getById: jest.fn(async () => ({ok: true as const, value: {id: 'p1', name: 'P1'}})),
    create: jest.fn(async () => ({ok: true as const, value: {id: 'p-new', name: 'N'}})),
    rename: jest.fn(async () => ({ok: true as const, value: {id: 'p1', name: 'N'}})),
    copy: jest.fn(async () => ({ok: true as const, value: {id: 'p-copy', name: 'N'}})),
    deleteByIds: jest.fn(async () => ({ok: true as const, value: undefined})),
    subscribeChanges: jest.fn(() => () => undefined),
});
// chatSessions 槽：真服务 class 零参构造（依赖改类内取值属性后经登记表现取），
// sessionRepository 槽给 mockRuntime.sessions 同一批 jest 桩桥接的 repo 形态（chatSessions
// 行改造后 list/remove 走 sessionRepository，删除守卫/判活/订阅/遗忘口走 manager 行，
// 草稿清场走 sessions 窄口、保活清场走 notifications）——断言面保持打在原
// mockRuntime.sessions jest 桩上，语义不变；转发箭头延迟解引用。
fakeServices('sessionRepository', {
    listByProject: (projectId: string) => mockRuntime.sessions.listByProject(projectId),
    create: (projectId: string, options?: {title?: string | null; autoTitlePrefix?: string}) => mockRuntime.sessions.create(projectId, options),
    rename: (id: string, title: string) => mockRuntime.sessions.rename(id, title),
    copy: (id: string) => mockRuntime.sessions.copy(id),
    markDeleted: (ids: readonly string[]) => mockRuntime.sessions.delete(ids),
    resumeCopies: () => mockRuntime.sessions.resumeCopies(),
});
fakeServices('sessions', mockRuntime.sessions);
fakeServices('notifications', {stopKeepAliveService: jest.fn(async () => undefined)});
// eventService 槽：EventService 把核心包事件转成「变了」通知供 hook 订阅；本测试只发布 agent
// 事件、不发 session/project/vfs 事件，中继行为不被消费，无操作替身即可（订阅口返回退订函数）。
fakeServices('eventService', {
    subscribeProjectChanges: () => () => undefined,
    subscribeSessionChanges: () => () => undefined,
    subscribeTransfers: () => () => undefined,
    active: 0,
});
// 手机端单服务收口：sessionService 槽的假件把会话方法转发到 mockRuntime.sessions 的
// jest 桩（断言面不变），补齐 hook 要的 activity / subscribeChanges 两个窄口。
fakeServices('sessionService', {
    listByProject: (projectId: string) => mockRuntime.sessions.listByProject(projectId),
    // SessionService 泛化查询口：useSessionList 经 queryByParams 拉会话清单（旧 listByProject 的参数化形态）；
    // 桥回 mockRuntime.sessions.listByProject，测试对它的 mockImplementation 照常生效。
    queryByParams: (params: {projectId: string; parentSessionId?: null | string}) => mockRuntime.sessions.listByProject(params.projectId),
    // 泛化查改口：ChatAgentMeta 经 queryById 查单会话；useSessionActions 的 rename 走 updateByParams、
    // 整批删除走 deleteByParams——桥回旧 jest 桩，测试对 rename/delete 的断言照常生效。
    queryById: (id: string) => mockRuntime.sessions.queryById(id),
    updateByParams: (changes: {id: string; title?: string}) => mockRuntime.sessions.rename(changes.id, changes.title ?? 'S1'),
    deleteByParams: (params: {ids: readonly string[]}) => mockRuntime.sessions.delete(params.ids),
    create: (projectId: string, options?: {title?: string | null; autoTitlePrefix?: string}) => mockRuntime.sessions.create(projectId, options ?? {autoTitlePrefix: coreT('label.chat.new_session')}),
    rename: (id: string, title: string) => mockRuntime.sessions.rename(id, title),
    copy: (id: string) => mockRuntime.sessions.copy(id),
    delete: (ids: readonly string[]) => mockRuntime.sessions.delete(ids),
    stop: (sessionId: string) => {
        mockRuntime.sessionStreamUnitManager.stop(sessionId);
        return {ok: true as const, value: undefined};
    },
    hasActiveRun: (sessionId: string) => Boolean(mockRuntime.sessionStreamUnitManager.hasActiveRun(sessionId)),
    activity: () => {
        const manager = mockRuntime.sessionStreamUnitManager as SessionStreamUnitManager;
        return {
            activeIds: new Set(manager.activeSessionIds()),
            interruptedIds: new Set(manager.interruptedSessionIds()),
            subscribe: (listener: () => void) => manager.subscribe(listener),
        };
    },
    subscribeChanges: () => () => undefined,
});
// chat 槽：真链路替身（chat 服务行 → chatRepository → core ChatParts 纯包装）——partition /
// isPlainUserText / toolCardPath / detectQuery 等纯逻辑成员按真实现走（依赖改类内
// 取值属性后两行体零参构造，chatRepository 槽给真仓储）。
fakeServices('chatRepository', new ChatRepository());
fakeServices('chat', new DefaultChatService());
// annotateDraft 槽：真链路实例（壳 class 零参构造，annotateDraftRepository 槽给核心常驻行，
// 状态真源 annotateDraft 行不变）。
fakeServices('annotateDraftRepository', CoreServices.get('annotateDraftService'));
fakeServices('annotateDraft', new AnnotateDraftService());
// chatMessages 槽：streamUnits 延迟解引用 harness manager（beforeEach 每用例重建），
// Provider 挂载期的连接口与压缩/分叉三口给薄假件（本套件不驱动这些路径）。
fakeServices('chatMessages', {
    streamUnits: () => mockRuntime.sessionStreamUnitManager,
    backgroundConnectMcp: jest.fn(async () => undefined),
    abortCompaction: jest.fn(),
    runManualCompaction: jest.fn(async () => undefined),
    fork: jest.fn(async () => undefined),
});
// chatSessionsApi 槽：真工厂桥接（草稿三薄委托走真 ChatComposerDraft，持久化
// 窄口打回 mockRuntime.sessions 的 jest 桩）；loadAgentMeta 经真服务转接进
// chat-agent-meta mock（Result 形状，scope 消费契约）。
// getCurrentModelId / resolveModelDisplayLabel 是 scope 侧在途改造的新成员
//（端口尚未收录）：按 scope 消费语义给 Result / {exists} 替身，读 mockRuntime.state。
fakeServices('state', mockRuntime.state);
fakeServices('agentRegistry', {});
fakeServices('coreProviders', {});
fakeServices('models', {});
fakeServices('chatSessionsApi', {
    ...new SessionsApi(),
    getCurrentModelId: async () => ({ok: true as const, value: await mockRuntime.state.getCurrentModelId()}),
    resolveModelDisplayLabel: jest.fn(async () => ({exists: true})),
});
// files 槽（files 行）：挂载期只建句柄不调方法（list/read 在使用时才走），给空壳工厂桩。
fakeServices('files', {sessionVfs: jest.fn(() => ({})), openWorkplace: jest.fn(() => ({}))});
// 手机端单服务：useChatTabScope 链接探测直接取 vfsService 行；本套件不驱动 VFS 探测，给空壳。
fakeServices('vfsService', {});
// agentActivity / chatConfig 两槽：与旧 services mock 同语义（isActive 恒 false、
// subscribe 返回退订函数；richText.read 返回 false——同 appUi 'false' 的旧链，富文本关）。
fakeServices('agentActivity', {isActive: jest.fn(() => false), subscribe: jest.fn(() => () => undefined)});
fakeServices('chatConfig', {
    richText: {read: jest.fn(async () => false)},
    // 发送路径的流式开关（Result 形状，错误通道迁移四期口径）。
    preferences: {getLlmStreamEnabled: jest.fn(async () => ({ok: true as const, value: true}))},
});
// projectComposerStatus / workplaceBlock 两槽：composer 状态投影与会话 kkv 清理口，
// 本套件不驱动其业务路径，给同签名薄假件。
fakeServices('projectComposerStatus', {
    forSession: jest.fn(async () => []),
    refreshAfterFloorOrCompaction: jest.fn(async () => undefined),
    refreshAfterSessionKkvCleared: jest.fn(async () => undefined),
});
fakeServices('workplaceBlock', {clearSessionKkv: jest.fn(async () => undefined)});
jest.mock('@/lib/repository/ui-pref/impl/ui-pref.repository', () => ({
    UiPrefRepository: {
        ...jest.requireActual<Record<string, unknown>>('@/lib/repository/ui-pref/impl/ui-pref.repository'),
        readBoolPref: jest.fn(async () => false),
    },
}));

// `{virtual: true}`：`session-messages-loader` 已随「Wave D 死通道删净」退役删除
// （6594b67c9），但本 mock 一直留着——不带 virtual 时 jest 解析不到模块，
// 整套件在加载期就炸（与本用例无关的 HEAD 既有红）。loader 的 hook 消费方早已退役，
// 这个 mock 现在是纯历史残留，virtual 挂个幻影模块即可让套件重新跑起来。
jest.mock(
    '../src/lib/service/chat/session-messages-loader',
    () => ({
        loadSessionMessagesTail: (...args: any[]) => mockLoadTail(...args),
        loadSessionMessagesPage: (...args: any[]) => mockLoadPage(...args),
    }),
    {virtual: true},
);

// AppHeader 换替身但要把 subrow 插槽渲染出来：ChatSubrow（新建会话按钮）
// 挂在 subrow prop 里，mock 成 null 会让整条 subrow 接线观察不到。
jest.mock('../src/components/chrome/AppHeader', () => ({
    AppHeader: (props: any) => props.subrow ?? null,
}));
jest.mock('../src/components/chat/ChatMetaBar', () => ({
    ChatMetaBar: () => null,
}));
jest.mock('../src/ui/sheet/BottomSheetMenu', () => ({
    BottomSheetMenu: (props: any) => {
        mockBottomSheetPropsList.push(props);
        return null;
    },
}));
jest.mock('@/components/projects/ProjectDrawer', () => ({
    ProjectDrawer: () => null,
}));
jest.mock('@/components/chat/ChatSubrow', () => ({
    ChatSubrow: (props: any) => {
        mockChatSubrowProps = props;
        return null;
    },
}));
jest.mock('@/components/chat/SessionRowMenu', () => ({
    SessionRowMenu: (props: any) => {
        mockSessionRowMenuPropsList.push(props);
        return null;
    },
}));
jest.mock('../src/components/provider/ModelPickerModal', () => ({
    ModelPickerModal: () => null,
}));
// useVfsFileManager mock 的稳定句柄：canGoUp 是 jest.fn，用例可改写返回值，
// 断言「返回状态注册」读到了项目工作区的句柄。toolbar / batch 模型是模块级
// 可换引用的对象（getter 读取）：用例换对象引用即可驱动 onModelState 快照流动。
type MockMenuItem = {key: string; label?: string; disabled?: boolean; subMenu?: MockMenuModel};
type MockMenuModel = {open: jest.Mock; close: jest.Mock; onSelect: jest.Mock; visible: boolean; items: MockMenuItem[]};
type MockBatchModel = {active: boolean; count: number; canMove: boolean; allSelected: boolean; move: jest.Mock; remove: jest.Mock; selectAll: jest.Mock; exit: jest.Mock};
const mockVfsToolbar: {busy: boolean; moreMenu: MockMenuModel | null} = {busy: false, moreMenu: null};
let mockVfsBatchModel: MockBatchModel = {active: false, count: 0, canMove: false, allSelected: false, move: jest.fn(), remove: jest.fn(), selectAll: jest.fn(), exit: jest.fn()};
const mockVfsHandle = {
    canGoUp: jest.fn(() => false),
    // 句柄上的工具栏 / 批量模型与 hook 返回的是同一份（宿主经 ref 读「更多」菜单项与批量态）。
    get toolbar() {
        return mockVfsToolbar;
    },
    get batch() {
        return mockVfsBatchModel;
    },
    goUp: () => undefined,
    reload: async () => undefined,
};
jest.mock('@/lib/hooks/vfs/useVfsFileManager', () => ({
    useVfsFileManager: () => ({handle: mockVfsHandle, toolbar: mockVfsToolbar, batch: {active: false, selectedIds: new Set(), selectedCount: 0, movePickerOpen: false, exit: () => undefined, toggle: () => undefined, longPress: () => undefined, isSelected: () => false, setMovePickerOpen: () => undefined}, rows: [], loading: false, currentPath: '/', rootPath: '/', pathText: '/', crumbs: [], goTo: () => undefined, canGoUp: false, readOnly: false, hasWorkplace: false, menuPath: null, menuRow: undefined, importSheetTarget: null, dirRuleOpen: false, dirRuleInitial: undefined, prompt: null, confirm: null, movePickerBlockedPaths: [], pull: null, push: null, actions: {onGoUp: () => undefined, onOpenDir: () => undefined, onOpenFile: () => undefined, onRowToggle: () => undefined, onRowLongPress: () => undefined, onRowMenuOpen: () => undefined, onEntityMenuSelect: () => undefined, onImportSheetOpen: () => undefined, onImportFormSelect: () => undefined, onBatchDelete: () => undefined, onBatchMoveOpen: () => undefined, onMovePickerClose: () => undefined, onMovePickerConfirm: () => undefined, onDirRuleClose: () => undefined, onDirRuleSave: async () => undefined, onPromptCancel: () => undefined, onPromptSubmit: () => undefined, onConfirmAccept: () => undefined, onConfirmCancel: () => undefined, onMenuClose: () => undefined, onImportSheetClose: () => undefined}}),
}));
jest.mock('../src/components/vfs/VfsFileManager', () => ({
    VfsFileManager: () => null,
}));
jest.mock('../src/ui/dialog/TextInputDialog', () => ({
    TextInputDialog: (props: any) => {
        mockTextInputProps = props;
        return null;
    },
}));
jest.mock('../src/ui/dialog/ConfirmDialog', () => ({
    ConfirmDialog: (props: any) => {
        mockConfirmProps = props;
        return null;
    },
}));

jest.mock('../src/components/chat/MessageEditModal', () => ({
    MessageEditModal: () => null,
}));
jest.mock('../src/components/agents/AgentPickerModal', () => ({
    AgentPickerModal: () => null,
}));

import {ChatTabScreen} from '@/screens/chat/ChatTabScreen';
import {ChatSubrow} from '@/components/chat/ChatSubrow';

/**
 * 会话行 ⋮ 菜单（SessionRowMenu mock 的 props，按 sessionId 认领）。
 */
function sessionRowMenu(sessionId = 's1'): any {
    const found = [...mockSessionRowMenuPropsList]
        .reverse()
        .find(props => props.sessionId === sessionId);
    if (found == null) {
        throw new Error('会话行 ⋮ 菜单未渲染');
    }
    return found;
}

/**
 * 当前屏上的会话列表面板（RN 会话列表本体）。
 *
 * 按独有 props 面认领（`onBatchLongPress` + `onOpenConversation` 只有会话列表有）。
 */
function sessionListPanel(
    root: TestRenderer.ReactTestInstance,
): TestRenderer.ReactTestInstance {
    const found = root.findAll(
        n =>
            typeof n.props?.onBatchLongPress === 'function' &&
            typeof n.props?.onOpenConversation === 'function',
        {deep: true},
    );
    const picked = found[0];
    if (picked == null) {
        throw new Error('SessionListPanel 未渲染');
    }
    return picked;
}

/** 点 RN 会话行进会话（SessionRow 的 testID 即行身份，onPress 在行根上）。 */
async function enterConversation(
    tree: TestRenderer.ReactTestRenderer,
): Promise<void> {
    const row = tree.root.findByProps({testID: 'session-row-s1'});
    await act(async () => {
        row.props.onPress();
    });
}

describe('ChatTabScreen integration', () => {
    /** 本用例内挂载的树登记——afterEach 统一卸载（防 mock props 跨用例污染）。 */
    const mountedTrees: TestRenderer.ReactTestRenderer[] = [];

    function mountScreen(): TestRenderer.ReactTestRenderer {
        const tree = TestRenderer.create(<ChatTabScreen />);
        mountedTrees.push(tree);
        return tree;
    }

    beforeEach(() => {
        jest.useFakeTimers();
        mockFocusInvoked = false;
        mockBackHandlerState = null;
        mockBackHandlerActions = null;
        mockBottomSheetPropsList = [];
        mockSessionRowMenuPropsList = [];
        mockTextInputProps = null;
        mockConfirmProps = null;
        mockChatSubrowProps = null;
        mockShowToast = jest.fn();
        mockVfsHandle.canGoUp.mockReset().mockImplementation(() => false);
        mockVfsToolbar.moreMenu = null;
        mockVfsBatchModel = {active: false, count: 0, canMove: false, allSelected: false, move: jest.fn(), remove: jest.fn(), selectAll: jest.fn(), exit: jest.fn()};
        mockLoadTail.mockClear();
        mockLoadPage.mockClear();
        mockRunAgentTurn.mockClear();
        mockRuntime.messages.listBySession.mockClear();
        // queryByParams 默认实现每用例重置（个别用例会覆盖成「多取一条」形态）。
        mockRuntime.messages.queryByParams.mockClear();
        mockRuntime.messages.queryByParams.mockImplementation(async (params: {beforeSeq?: number}) => (params.beforeSeq != null
            ? {ok: true as const, value: [{id: 'older-probe', seq: 1, role: 'user' as const, content: {blocks: [{type: 'text' as const, text: 'old'}]}}]}
            : {ok: true as const, value: [mockTailMessage]}));
        // 每用例重建 eventBus 与 manager（与 Provider retry 重建同形：先 dispose）。
        mockHarnessManager?.dispose();
        mockRuntime.eventBus = new SimpleEventBus();
        mockHarnessManager = buildHarnessManager();
        mockRuntime.sessionStreamUnitManager = mockHarnessManager;
        // 视图缓存是模块级单例，跨用例残留会干扰「回源 vs 缓存命中」断言。
        SessionViewCache.clearAll();
        clearMockWebViewPostMessages();
        mockRuntime.abortRegistry.has.mockImplementation(() => false);
    });

    afterEach(async () => {
        // 用例树统一卸载：mockLatest*Props 是模块级全局，旧树若在后续用例的
        // 渲染批次里落下更新，会把捕获的 props 覆盖回旧值（跨用例污染）。
        for (const tree of mountedTrees.splice(0)) {
            await act(async () => {
                tree.unmount();
            });
        }
        mockHarnessManager?.dispose();
        mockHarnessManager = undefined;
        jest.useRealTimers();
    });

    it('loads initial tail and paginates older without listBySession dependency', async () => {
        // Step 2 单查询化造数：tail 一次取 41 条（页大小 40 + 1），queryByParams 降序回
        // （最新在前）——调用方 reverse 成 seq 升序后裁去多取的最旧一行（seq=1），裁剪后
        // 首行仍为 mockTailMessage（seq=2，分页锚点不变），hasMore=true 使入口可见。
        mockRuntime.messages.queryByParams.mockImplementation(async (params: {beforeSeq?: number}) => {
            if (params.beforeSeq != null) {
                return {ok: true as const, value: [mockOlderMessage]};
            }
            return {
                ok: true as const,
                value: [
                    ...Array.from({length: 39}, (_, i) => ({
                        id: `m-fill-${i}`,
                        seq: 41 - i,
                        role: 'assistant' as const,
                        content: {blocks: [{type: 'text' as const, text: `fill-${i}`}]},
                    })),
                    mockTailMessage,
                    mockOlderMessage,
                ],
            };
        });
        let tree: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = mountScreen();
        });
        await enterConversation(tree!);

        // 无单元（非运行态会话，Step 7 收口）：manager 的 idle 消息路径兜底——走
        // runtime.messages 窄口 queryByParams，不经 session-messages-loader（已退役）。
        // Step 2 单查询化：tail 多取一条（页大小 40 + 1）判定 hasMore。
        expect(mockRuntime.messages.queryByParams).toHaveBeenCalledWith({
            sessionId: 's1',
            limit: 41,
            descending: true,
        });
        expect(mockRuntime.messages.listBySession).not.toHaveBeenCalled();

        await requestLoadOlder(tree!.root);

        expect(mockRuntime.messages.queryByParams).toHaveBeenCalledWith({
            sessionId: 's1',
            limit: 40,
            beforeSeq: 2,
            descending: true,
        });
    });

    it('有单元时消息面走单元管线：tail 与分页都经 queryByParams 窄口、不经退役 loader', async () => {
        // Step 2 单查询化造数：同上——tail 一次取 41 条（降序），reverse 裁去最旧后
        // 首行为 mockTailMessage（seq=2，beforeSeq=2 不变）。
        mockRuntime.messages.queryByParams.mockImplementation(async (params: {beforeSeq?: number}) => {
            if (params.beforeSeq != null) {
                return {ok: true as const, value: [mockOlderMessage]};
            }
            return {
                ok: true as const,
                value: [
                    ...Array.from({length: 39}, (_, i) => ({
                        id: `m-fill-${i}`,
                        seq: 41 - i,
                        role: 'assistant' as const,
                        content: {blocks: [{type: 'text' as const, text: `fill-${i}`}]},
                    })),
                    mockTailMessage,
                    mockOlderMessage,
                ],
            };
        });
        // 先建立 s1 的活跃单元（startRun 受理 + RUN_STARTED 回填）。
        mockHarnessManager!.startRun('s1', 'p1', 'hi');
        mockRuntime.eventBus.publish(EVENT_AGENT_RUN_STARTED, {
            sessionId: 's1',
            projectId: 'p1',
            runId: 'r1',
        });

        let tree: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = mountScreen();
        });
        await enterConversation(tree!);

        // 单元消息面：queryByParams（单元窄口）而非已退役的 session-messages-loader。
        // Step 2 单查询化：tail 多取一条（页大小 40 + 1）判定 hasMore。
        expect(mockRuntime.messages.queryByParams).toHaveBeenCalledWith({
            sessionId: 's1',
            limit: 41,
            descending: true,
        });
        expect(mockLoadTail).not.toHaveBeenCalled();

        await requestLoadOlder(tree!.root);

        expect(mockRuntime.messages.queryByParams).toHaveBeenCalledWith({
            sessionId: 's1',
            limit: 40,
            beforeSeq: 2,
            descending: true,
        });
        expect(mockLoadPage).not.toHaveBeenCalled();
    });

    it('wires bursty stream deltas through unit buffers to projection partial', async () => {
        let tree: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = mountScreen();
        });
        await enterConversation(tree!);

        // 起 run + 连发三段 delta（Step 8 迁居：原先这段是 mock `ChatComposer`
        // 里一个 `emit-bursty-stream` 按钮的 onPress，组件删了改由用例直接发事件，
        // 断的仍是「单元 ingress 合并窗 → apply 节拍 → 投影 partial」这条节拍链）。
        await act(async () => {
            const bus = mockRuntime.eventBus;
            mockHarnessManager!.startRun('s1', 'p1', 'hi');
            bus.publish(EVENT_AGENT_RUN_STARTED, {
                sessionId: 's1',
                projectId: 'p1',
                runId: 'r1',
            });
            for (const text of ['A', 'B', 'C']) {
                bus.publish(EVENT_AGENT_STREAM_TEXT_DELTA, {
                    sessionId: 's1',
                    runId: 'r1',
                    text,
                });
            }
        });
        // 单元 ingress 32ms 合并窗口：delta 不会同步进 apply 缓冲，投影不动。
        expect(mockHarnessManager!.snapshot('s1')?.partialText).toBe('');

        await act(async () => {
            jest.advanceTimersByTime(32);
        });
        // 合并后一块 text chunk 进 apply 缓冲（64ms 节拍未到），投影仍不动。
        expect(mockHarnessManager!.snapshot('s1')?.partialText).toBe('');

        await act(async () => {
            jest.advanceTimersByTime(64);
        });
        // apply 节拍到：partial 进投影（统一宿主的流式面从这条投影读）。
        expect(mockHarnessManager!.snapshot('s1')?.partialText).toBe('ABC');
    });

    it('T-SP26 / T-R3 顺序：重进注入的 streamDelta 晚于 sessionSnapshot（先 snapshot 后 inject）', async () => {
        // 重进恢复现场：s1 的 run 进行中且单元已有 partial；统一宿主是这屏唯一
        // 转录面，sessionSnapshot 与注入 delta 都经桥的 postToWeb（webview mock
        // 落盘）按序记录。
        mockHarnessManager!.startRun('s1', 'p1', 'hi');
        mockRuntime.eventBus.publish(EVENT_AGENT_RUN_STARTED, {
            sessionId: 's1',
            projectId: 'p1',
            runId: 'r1',
        });
        mockRuntime.eventBus.publish(EVENT_AGENT_STREAM_TEXT_DELTA, {
            sessionId: 's1',
            runId: 'r1',
            text: '重进恢复的 partial 正文',
        });
        // 等 apply 节拍（32ms ingress + 64ms apply）把 partial 落进单元投影。
        await act(async () => {
            jest.advanceTimersByTime(96);
        });
        expect(mockHarnessManager!.snapshot('s1')?.partialText).toBe(
            '重进恢复的 partial 正文',
        );

        let tree: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = mountScreen();
        });
        const root = tree!.root;

        // 进入会话：消息面水合（queryByParams 默认桩就绪）。
        await enterConversation(tree!);
        await act(async () => {
            await Promise.resolve();
        });

        // web 侧 ready：webReady=true 后宿主直发 sessionSnapshot（needsOpenSnapshot
        // 路径）。流式投影迭代起，重进恢复不再注入 delta——流式正文由快照末片的
        // 流式行 + `stream` 检查点承载（spec C9 快照段 / T-SP26）。
        const WebViewMock = require('react-native-webview')
            .default as React.ComponentType<{
            onMessage?: (event: {nativeEvent: {data: string}}) => void;
        }>;
        const webViews = root
            .findAllByType(WebViewMock)
            .filter(n => typeof n.props.onMessage === 'function');
        // 单 WebView：转录 + 输入框 dock 合流到一个实例（合并前这里是 2 个）。
        expect(webViews).toHaveLength(1);
        await act(async () => {
            webViews[0]!.props.onMessage?.({
                nativeEvent: {
                    data: JSON.stringify(makeTranscriptReadyPayload()),
                },
            });
        });
        // 冲洗 RAF/deferred 定时器（快照分片让步与增量判路共用）
        await act(async () => {
            jest.advanceTimersByTime(64);
        });
        await act(async () => {
            await Promise.resolve();
        });

        // 统一宿主的下行信封是 v:2——用它的宽松 decoder 取 type/payload
        // （旧的 decodeHostToTranscript 对 v !== 1 直接 throw，会把断言变成误判）。
        const decoded = mockWebViewPostMessages
            .map(raw => ChatConversationBridge.decodeConversationUpstream(raw))
            .filter(r => r.ok)
            .map(
                r =>
                    (
                        r as {
                            ok: true;
                            message: {type: string; payload: Record<string, unknown>};
                        }
                    ).message,
            );
        const types = decoded.map(message => message.type);
        expect(types).toContain('sessionSnapshot');
        // 重进注入链已删：不再有 singleton raw-delta 注入消息。
        expect(types).not.toContain('streamDelta');

        const snapshots = decoded.filter(m => m.type === 'sessionSnapshot');
        const last = snapshots.at(-1)!;
        const stream = last.payload.stream as
            | {id: string; seq: number; status: string}
            | undefined;
        expect(stream).toMatchObject({status: 'streaming'});
        expect(typeof stream!.id).toBe('string');

        // 同一代次的所有分片拼起来：流式行 id 是 streamId、文本即单元 partial。
        const sameGeneration = snapshots.filter(
            snapshot => snapshot.payload.generation === last.payload.generation,
        );
        const rows = sameGeneration.flatMap(
            snapshot => snapshot.payload.rows as Array<Record<string, unknown>>,
        );
        const streamingRow = rows.find(row => row.id === stream!.id);
        expect(streamingRow).toMatchObject({
            kind: 'message',
            role: 'assistant',
            status: 'streaming',
            text: '重进恢复的 partial 正文',
        });
    });

    it('会话列表停止入口：run 活跃时菜单判据置位并调 manager.stop(会话 id，R14 中止单源在核心)', async () => {
        let tree: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = mountScreen();
        });

        // 无活跃 run：菜单开着但 running 判据未置位（「停止生成」项由
        // SessionRowMenu 按 running 自渲染，这里观测判据与分发）。
        await act(async () => {
            sessionListPanel(tree!.root).props.onOpenMenu('s1');
        });
        expect(sessionRowMenu('s1').visible).toBe(true);
        expect(sessionRowMenu('s1').running).toBe(false);

        // s1 run 活跃（受理即 starting）：菜单 running 判据置位，选中即走 stop。
        mockHarnessManager!.startRun('s1', 'p1', 'hi');
        await act(async () => {
            await Promise.resolve();
        });
        expect(sessionRowMenu('s1').running).toBe(true);
        const stopSpy = jest.spyOn(mockHarnessManager!, 'stop');
        await act(async () => {
            sessionRowMenu('s1').onSelect('stop');
        });
        expect(stopSpy).toHaveBeenCalledWith('s1'); // R14：stop 直收 sessionId，abort 键拼装在核心 abortRun 内
        stopSpy.mockRestore();
    });

    it('面板与 subrow 接线：create / rename / copy / delete 各走既有宿主动作', async () => {
        let tree: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = mountScreen();
        });
        const panel = sessionListPanel(tree!.root);

        // create：走 subrow 的新建按钮（service.create 内部先 listByProject 取名再 create）
        mockRuntime.sessions.create.mockClear();
        mockRuntime.sessions.create.mockImplementation(async () => ({
            ok: true as const,
            value: {id: 's-new', title: '新建会话', updatedAtMs: 8},
        }));
        await act(async () => {
            mockChatSubrowProps.onCreateSession();
        });
        // 起名去重编号收进核心（R17）：服务只把译文好的起名前缀传给核心，标题不再端上拼。
        expect(mockRuntime.sessions.create).toHaveBeenCalledWith(
            'p1',
            {autoTitlePrefix: 'label.chat.new_session'},
        );

        // rename：走既有 prompt（TextInputDialog mock 捕获 props 当观察面）
        expect(mockTextInputProps?.visible).toBe(false);
        mockRuntime.sessions.rename.mockClear();
        await act(async () => {
            panel.props.onRenameRequest('s1');
        });
        expect(mockTextInputProps?.visible).toBe(true);
        expect(mockTextInputProps?.initialValue).toBe('S1');
        await act(async () => {
            await mockTextInputProps.onSubmit('S1 改名');
        });
        expect(mockRuntime.sessions.rename).toHaveBeenCalledWith('s1', 'S1 改名');

        // copy：走 service.copy（只落占位，随后后台 resumeCopies）
        mockRuntime.sessions.copy.mockClear();
        await act(async () => {
            panel.props.onCopySession('s1');
        });
        expect(mockRuntime.sessions.copy).toHaveBeenCalledWith('s1');

        // delete：停在确认弹窗这一步（不直删）
        mockRuntime.sessions.delete.mockClear();
        await act(async () => {
            panel.props.onDeleteRequest('s1');
        });
        expect(mockConfirmProps?.visible).toBe(true);
        expect(mockRuntime.sessions.delete).not.toHaveBeenCalled();
    });

    it('T-M9：openConversation 对 copyStatus 非空的会话不切换子视图并提示', async () => {
        mockRuntime.sessions.listByProject.mockImplementation(async () => ({
            ok: true,
            value: [
                {id: 's1', title: 'S1', updatedAtMs: 1},
                {id: 's2', title: 'S2', updatedAtMs: 2, copyStatus: 'copying'},
            ],
        }));
        let tree: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = mountScreen();
        });
        const panel = sessionListPanel(tree!.root);

        // 占位行（复制中）进会话：提示 + 停在列表，不切子视图。
        await act(async () => {
            panel.props.onOpenConversation({id: 's2', title: 'S2', updatedAtMs: 2, copyStatus: 'copying'});
        });
        expect(mockShowToast).toHaveBeenCalledTimes(1);
        expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('尚未就绪'));
        expect(mockBackHandlerState.chatSubview).toBe('sessions');

        // 对照：正常会话照常进入。
        await act(async () => {
            panel.props.onOpenConversation({id: 's1', title: 'S1', updatedAtMs: 1});
        });
        expect(mockBackHandlerState.chatSubview).toBe('conversation');
    });

    it('批量胶囊接线：进批量 → 底部操作胶囊替换主导航 → 批量删除停在确认弹窗，确认后整批标记并退出批选', async () => {
        let tree: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = mountScreen();
        });
        const panel = sessionListPanel(tree!.root);

        // 非批量态：面板交出的批量计数为 0，底部没有操作胶囊。
        expect(panel.props.batchActive).toBe(false);
        expect(panel.props.selectedCount).toBe(0);
        expect(tree!.root.findAllByProps({testID: 'chat-session-batch-capsule'})).toHaveLength(0);

        // 长按 s1 进批量并勾上（useBatchSelection.longPress）；列表里再补一行 s2 供勾选。
        mockRuntime.sessions.listByProject.mockImplementation(async () => ({
            ok: true,
            value: [
                {id: 's1', title: 'S1', updatedAtMs: 1},
                {id: 's2', title: 'S2', updatedAtMs: 2},
            ],
        }));
        await act(async () => {
            panel.props.onBatchLongPress('s1');
        });
        // 胶囊出现且勾上的那一项让删除 / 复制可点。
        const capsuleNode = () => tree!.root.findByProps({testID: 'chat-session-batch-capsule'});
        expect(capsuleNode()).toBeDefined();
        for (const key of ['delete', 'copy']) {
            const action = tree!.root.findByProps({testID: `chat-session-batch-${key}`});
            expect(action.props.accessibilityState.disabled).toBe(false);
            expect(typeof action.props.onPress).toBe('function');
        }
        // 再取消勾选到 0：删除 / 复制置灰（处理器卸掉，点不动）。
        await act(async () => {
            sessionListPanel(tree!.root).props.onToggleSelect('s1');
        });
        for (const key of ['delete', 'copy']) {
            const action = tree!.root.findByProps({testID: `chat-session-batch-${key}`});
            expect(action.props.accessibilityState.disabled).toBe(true);
            expect(action.props.onPress).toBeUndefined();
        }
        await act(async () => {
            sessionListPanel(tree!.root).props.onToggleSelect('s1');
        });
        await act(async () => {
            sessionListPanel(tree!.root).props.onToggleSelect('s2');
        });
        const batched = sessionListPanel(tree!.root);
        expect(batched.props.batchActive).toBe(true);
        // 批量真源在 sessionActions：顶栏行元素（BatchMode top 插槽）经宿主转交给 ChatSubrow，
        // 已选数也随它走。
        expect(tree!.root.findByType(ChatSubrow).props.batchTop.props.selectedCount).toBe(2);
        expect(batched.props.isSelected('s1')).toBe(true);
        // 选中后操作项解禁。
        expect(tree!.root.findByProps({testID: 'chat-session-batch-delete'}).props.onPress).toBeDefined();

        // 批量胶囊点「删除」→ 停在确认弹窗（ConfirmDialog），**不**直删
        mockRuntime.sessions.delete.mockClear();
        await act(async () => {
            tree!.root.findByProps({testID: 'chat-session-batch-delete'}).props.onPress();
        });
        expect(mockConfirmProps?.visible).toBe(true);
        expect(mockConfirmProps?.message).toBe('确定删除选中的 2 个会话？');
        expect(mockRuntime.sessions.delete).not.toHaveBeenCalled();

        // 确认 → service.remove 整批标记（deleteFlow：一次传 ids）
        await act(async () => {
            mockConfirmProps.onConfirm();
            for (let i = 0; i < 6; i++) {
                await Promise.resolve();
            }
        });
        expect(mockRuntime.sessions.delete).toHaveBeenCalledWith(['s1', 's2']);
        // 删除成功后批选自动退出（confirmDelete 内 batch.exit）：操作胶囊随之消失。
        expect(sessionListPanel(tree!.root).props.batchActive).toBe(false);
        expect(tree!.root.findByType(ChatSubrow).props.batchTop).toBeNull();
        expect(tree!.root.findAllByProps({testID: 'chat-session-batch-capsule'})).toHaveLength(0);
    });

    it('子视图切换：sessions 视图下 ChatConversationPanel 不渲染，进会话后才渲染', async () => {
        // 回滚 SPA 化后的判据：`chatSubview === 'conversation'` 才挂对话面板，
        // 会话列表面板恒渲染（靠 visible 收起）。
        const {
            ChatConversationPanel,
        } = require('@/components/chat/ChatConversationPanel');
        let tree: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = mountScreen();
        });

        // 冷启动停在列表视图：对话面板整棵不挂，列表面板恒在树上且 visible
        expect(mockBackHandlerState.chatSubview).toBe('sessions');
        expect(tree!.root.findAllByType(ChatConversationPanel)).toHaveLength(0);
        expect(sessionListPanel(tree!.root).props.visible).toBe(true);

        await enterConversation(tree!);
        expect(tree!.root.findAllByType(ChatConversationPanel)).toHaveLength(1);
        expect(sessionListPanel(tree!.root).props.visible).toBe(false);

        // 返回键回列表：对话面板整棵卸载，列表面板照旧常驻
        expect(mockBackHandlerState.chatSubview).toBe('conversation');
        await act(async () => {
            mockBackHandlerActions.backFromConversation();
        });
        expect(tree!.root.findAllByType(ChatConversationPanel)).toHaveLength(0);
        expect(sessionListPanel(tree!.root).props.visible).toBe(true);
    });

    it('进过会话退回列表后，项目工作区的返回状态仍能注册（projectVfsRef 与会话 ref 分离）', async () => {
        // 项目浏览器与会话浏览器各自持 ref：会话面板卸载置空的是 ctx.workspaceVfsRef，
        // 项目工作区的句柄（projectVfsRef）不受牵连——两浏览器共用一只 ref 时，
        // 这条链会因 ref 被卸载置空而拿不到句柄，返回状态注册不上。
        mockVfsHandle.canGoUp.mockReturnValue(true);
        let tree: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = mountScreen();
        });

        // 进会话 → 退回列表：会话浏览器随面板卸载（旧实现会把共用的 ref 置 null）。
        await enterConversation(tree!);
        await act(async () => {
            mockBackHandlerActions.backFromConversation();
        });
        expect(mockBackHandlerState.chatSubview).toBe('sessions');

        // 切到项目工作区标签：返回状态按项目浏览器的句柄注册（canGoUp=true 即读到了句柄）。
        await act(async () => {
            mockChatSubrowProps.onChange('projects');
        });
        expect(mockBackHandlerState.workspaceCanGoUp()).toBe(true);
    });

    it('项目工作区：注册后目录变化（进入子目录）不重发状态，返回键仍按当前目录判断', async () => {
        // 注册时在根目录（canGoUp=false），随后进入子目录；状态若存快照，返回键会当成根目录
        // 直接切回会话列表。存活函数应在按下返回键时才读句柄。
        mockVfsHandle.canGoUp.mockReturnValue(false);
        let tree: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = mountScreen();
        });
        await act(async () => {
            mockChatSubrowProps.onChange('projects');
        });
        expect(mockBackHandlerState.workspaceCanGoUp()).toBe(false);

        mockVfsHandle.canGoUp.mockReturnValue(true);
        expect(mockBackHandlerState.workspaceCanGoUp()).toBe(true);
    });

    it('切到项目工作区时会话列表必须被隐藏、工作区显示；切回来时相反（隐藏面板的渲染跳过不能漏掉「变隐藏」那一次）', async () => {
        // 面板用 React.memo 在「保持隐藏」期间跳过父级重渲染；若把「变隐藏」那一次也跳过，
        // 隐藏样式永远写不上，两个面板会叠在一起。
        const {SessionListPanel} = jest.requireActual('@/components/chat/SessionListPanel') as typeof import('@/components/chat/SessionListPanel');
        const {WorkspacePanel} = jest.requireActual('@/components/chat/WorkspacePanel') as typeof import('@/components/chat/WorkspacePanel');
        const hidden = (node: TestRenderer.ReactTestInstance): boolean => {
            const flat = StyleSheet.flatten(node.props.style as never) as {display?: string} | undefined;
            return flat?.display === 'none';
        };
        let tree: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = mountScreen();
        });
        const sessionRoot = tree!.root.findByType(SessionListPanel).find(node => node.type === View);
        const workspaceHost = tree!.root.findByType(WorkspacePanel).parent!;

        expect(hidden(sessionRoot)).toBe(false);
        expect(hidden(workspaceHost)).toBe(true);

        await act(async () => {
            mockChatSubrowProps.onChange('projects');
        });
        expect(hidden(sessionRoot)).toBe(true);
        expect(hidden(workspaceHost)).toBe(false);

        await act(async () => {
            mockChatSubrowProps.onChange('sessions');
        });
        expect(hidden(sessionRoot)).toBe(false);
        expect(hidden(workspaceHost)).toBe(true);
    });

    it('T-M6：文件域快照经 onModelState 送达标签行；批量态底部操作胶囊删除 / 移动 / 更多', async () => {
        let tree: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = mountScreen();
            await Promise.resolve();
        });
        // WorkspaceVfsBrowser 挂载即送状态镜像：hasBrowser = 快照已送达（浏览器已挂载）。
        expect(mockChatSubrowProps.fileToolbar.hasBrowser).toBe(true);
        // 非批量态：两路多选的顶栏行都没有（batchTop 为空），底部没有操作胶囊。
        expect(mockChatSubrowProps.batchTop).toBeNull();
        expect(mockChatSubrowProps.batchActive).toBe(false);
        expect(tree!.root.findAllByProps({testID: 'chat-workspace-batch-capsule'})).toHaveLength(0);

        // 文件批量态快照（batch.active=true）→ 工作区 BatchMode 挂载：batchActive 合成为 true，
        // 顶栏行元素（top 插槽产物）经 BatchTopRelay 转交 ChatSubrow，底部出现工作区操作胶囊：
        // 没选中时删除 / 移动置灰，「更多」照常可点（不依赖选中项）。
        mockVfsBatchModel = {...mockVfsBatchModel, active: true, count: 0, canMove: false};
        mockVfsToolbar.moreMenu = {open: jest.fn(), close: jest.fn(), onSelect: jest.fn(), visible: false, items: []};
        await act(async () => {
            mockChatSubrowProps.onChange('projects');
            await Promise.resolve();
        });
        expect(mockChatSubrowProps.batchActive).toBe(true);
        expect(mockChatSubrowProps.batchTop).not.toBeNull();
        expect(mockChatSubrowProps.batchTop.props.selectedCount).toBe(0);
        for (const key of ['delete', 'move']) {
            const action = tree!.root.findByProps({testID: `chat-workspace-batch-${key}`});
            expect(action.props.accessibilityState.disabled).toBe(true);
            expect(action.props.onPress).toBeUndefined();
        }
        // 点「更多」弹的是锚定浮层菜单（PopoverMenu，锚在这颗操作项上从上方弹出）：列出导入 / 导出 / 目录规则。
        const importOpen = jest.fn();
        const zipImportSelect = jest.fn();
        mockVfsToolbar.moreMenu!.items = [
            {
                key: 'import',
                label: '导入',
                subMenu: {visible: false, items: [{key: 'zip', label: 'ZIP 包'}], open: importOpen, close: jest.fn(), onSelect: zipImportSelect},
            },
            {key: 'create-file', label: '新建文件'},
            {key: 'export', label: '导出'},
            {key: 'directory-rule', label: '目录规则', disabled: true},
        ];
        // 菜单项在渲染期从句柄读取：来回切一次标签让宿主重新渲染。
        await act(async () => {
            mockChatSubrowProps.onChange('sessions');
            await Promise.resolve();
        });
        await act(async () => {
            mockChatSubrowProps.onChange('projects');
            await Promise.resolve();
        });
        // PopoverMenu 要量测替身 + 手动 onLayout 才出卡片（openPopoverMenu 一站式驱动）；
        // 本套件默认 fake timers，openPopoverMenu 的 setImmediate 等待要在真实定时器下跑。
        jest.useRealTimers();
        await openPopoverMenu(tree!.root, 'chat-workspace-batch-more', 'chat-workspace-batch-more-menu');
        // 浮层里的条目：testID 形如 chat-workspace-batch-more-item-导出。
        const menuItems = () => tree!.root.findAll(node => typeof node.props.onPress === 'function' && typeof node.props.testID === 'string' && node.props.testID.includes('-item-') && ['导入', '导出', '目录规则'].includes(node.props.accessibilityLabel));
        expect(menuItems().map(node => node.props.accessibilityLabel)).toEqual(['导入', '导出', '目录规则']);
        expect(menuItems()[2].props.disabled).toBe(true);
        // 普通项：先收菜单再派发动作；「导入」收起菜单并打开居中的导入形式弹窗。
        await act(async () => {
            menuItems()[1].props.onPress();
        });
        expect(menuItems()).toHaveLength(0);
        expect(mockVfsToolbar.moreMenu!.onSelect).toHaveBeenCalledWith('export');
        await openPopoverMenu(tree!.root, 'chat-workspace-batch-more', 'chat-workspace-batch-more-menu');
        await act(async () => {
            menuItems()[0].props.onPress();
        });
        expect(importOpen).toHaveBeenCalledTimes(1);
        expect(mockVfsToolbar.moreMenu!.open).not.toHaveBeenCalled();
        // 「导入」收起「更多」卡片后只交给子菜单模型（open 记下目标目录）；导入形式是居中的选项弹窗，
        // 由 VfsFileManager 渲染（use-vfs-file-manager 测试覆盖），这里不再在卡片里展开第二级。
        expect(importOpen).toHaveBeenCalledTimes(1);
        expect(mockVfsToolbar.moreMenu!.open).not.toHaveBeenCalled();
        expect(menuItems()).toHaveLength(0);
        expect(zipImportSelect).not.toHaveBeenCalled();

        // 勾选后（canMove=true）删除 / 移动解禁并转发句柄：remove / move 各调一次。
        // 快照只在浏览器重渲染时重推（mock 的 hook 不触发）：面板先切回会话、再切回
        // 工作区（两个 act，净零变化会被 React bailout 掉），WorkspaceVfsBrowser 重渲染
        // 时重新解构句柄，effect 按新 batch 引用重算签名后重推。
        mockVfsBatchModel = {...mockVfsBatchModel, count: 2, canMove: true};
        await act(async () => {
            mockChatSubrowProps.onChange('sessions');
            await Promise.resolve();
        });
        await act(async () => {
            mockChatSubrowProps.onChange('projects');
            await Promise.resolve();
        });
        await act(async () => {
            tree!.root.findAllByProps({testID: 'chat-workspace-batch-delete'}).find(n => typeof n.props.onPress === 'function')!.props.onPress();
            tree!.root.findAllByProps({testID: 'chat-workspace-batch-move'}).find(n => typeof n.props.onPress === 'function')!.props.onPress();
        });
        expect(mockVfsBatchModel.remove).toHaveBeenCalledTimes(1);
        expect(mockVfsBatchModel.move).toHaveBeenCalledTimes(1);
    });

    it('settled 单元宽限销毁后消息面不回退（最终 assistant 回复仍在，消息数不减）', async () => {
        // cr-func MF-1：run 收尾 → 30s 宽限到期单元销毁 → unitView 变 null →
        // 双源回退 useChatTabMessages。run 期间 hook 刷新被 manager 分支接管、
        // state 停留在 run 前旧快照——迁移沿补偿须以视图缓存恢复消息面。
        const finalUserMessage = {
            id: 'm-final-user',
            seq: 3,
            role: 'user',
            content: {blocks: [{type: 'text', text: 'hi'}]},
        };
        const finalAssistantMessage = {
            id: 'm-final-assistant',
            seq: 4,
            role: 'assistant',
            content: {blocks: [{type: 'text', text: '最终回复'}]},
        };

        let tree: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = mountScreen();
        });
        await enterConversation(tree!);

        // 无单元基线：hook 路径加载旧 tail（[mockTailMessage]）并写视图缓存。
        expect(conversationMessages(tree!.root)).toEqual([mockTailMessage]);

        // 发起 run 并回填 runId：hasUnit=true，消息面切到单元投影。
        await act(async () => {
            mockHarnessManager!.startRun('s1', 'p1', 'hi');
            mockRuntime.eventBus.publish(EVENT_AGENT_RUN_STARTED, {
                sessionId: 's1',
                projectId: 'p1',
                runId: 'r1',
            });
        });

        // run 收尾：DB tail 变为「本轮用户消息 + assistant 最终回复」，settle 的
        // force reload 把最终行写进单元消息面与视图缓存（无条件写）。
        mockRuntime.messages.queryByParams.mockImplementation(async () => ({
            ok: true as const,
            // 降序回（最新在前）：调用方 reverse 成 seq 升序 [finalUser, finalAssistant]。
            value: [finalAssistantMessage, finalUserMessage],
        }));
        await act(async () => {
            mockRuntime.eventBus.publish(EVENT_AGENT_RUN_FINISHED, {
                sessionId: 's1',
                projectId: 'p1',
                runId: 'r1',
                stopReason: 'end_turn',
            } as never);
            for (let i = 0; i < 5; i += 1) {
                await Promise.resolve();
            }
        });
        expect(conversationMessages(tree!.root)).toEqual([
            finalUserMessage,
            finalAssistantMessage,
        ]);

        // 推进 30s 宽限：单元销毁出表、unitView 变 null。若无迁移沿补偿，双源
        // 回退会把 hook 的 run 前旧快照（[mockTailMessage]）顶回屏幕。
        await act(async () => {
            jest.advanceTimersByTime(30_000);
            for (let i = 0; i < 5; i += 1) {
                await Promise.resolve();
            }
        });
        expect(mockHarnessManager!.snapshot('s1')).toBe(null);
        expect(conversationMessages(tree!.root)).toEqual([
            finalUserMessage,
            finalAssistantMessage,
        ]);
    });
});
