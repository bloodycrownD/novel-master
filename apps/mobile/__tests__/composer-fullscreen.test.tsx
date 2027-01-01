/**
 * T-FS2/T-FS3：chat 全屏编辑链的 **RN 侧**（⛶ 入口的宿主处置 / 退出回填）。
 *
 * ## 形态变迁
 *
 * T-FS1（⛶ 与同排 @/$ 同款圆钮的展平样式）随 legacy 转录引擎退役迁到
 * `chat-conversation-boot-script.test.ts` 的 T-CU10 段；composer-native-2026-10
 * 后 ⛶ 回到 RN——`NativeChatComposer` toolbar 的 fullscreen Pressable（其样式
 * 数值由 `native-composer-dock.test.tsx` 的 T-NC10 ⇄ dock-style.ts 断言面接管，
 * 按钮三态由同文件 T-NC7 锁）。
 *
 * 留下的 T-FS2/T-FS3 断的仍是 RN **全链路**，入口从 web 上行换成组件直连
 * （composer-native-2026-10 Step 5 起）：⛶ 点击 → 组件 emitDockAction('fullscreen')
 * → 面板转 controller.handleDockAction → openFullscreen → onOpenComposerFullscreen
 * → ChatTabScreen 路由 PromptEditor（composer 变体）。输入驱动经
 * `onComposerChangeText` 直连 controller（打字真源在输入组件内部，RN 侧落草稿 +
 * text 镜像）。**panel.integration 锁不到这段**：它 mock 掉 ChatTabProvider ctx
 * 与 NativeChatComposer，路由落点（navigate 参数）与退出回填只有本文件能断。
 *
 * 退出即回填（无保存按钮、无未保存拦截）：onExit → 写草稿 + bump
 * draftRestoreToken → controller 水化链重读 → **M7 命令式通道 ref.setText** →
 * 输入组件 setValue（断言面 = enriched-markdown-mock 的 `mockCalls.setValue`；
 * 旧「宿主下行 setText」桥消息已随 D4b 退役）。转录 webview（chat-transcript
 * 独立包）与 composer 链并行零依赖（D8），本文件不再做 ready 握手。
 *
 * 输入基座（EnrichedMarkdownTextInput）经 jest moduleNameMapper 落到
 * `test-utils/enriched-markdown-mock`——真实 `NativeChatComposer` 可渲染，断言
 * 视角是「全链路对 mock 输入组件的驱动行为」。
 *
 * 编辑器本体（markdown 预览/编辑互切）的屏内断言在
 * `prompt-editor-screen.test.tsx` 的 composer 变体用例里。
 */
import React from 'react';
import {StyleSheet} from 'react-native';
import type {ViewStyle} from 'react-native';
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {SimpleEventBus, TOKEN_ESTIMATE_START_RATES} from '@novel-master/core/common';
import {SessionStreamUnitManager} from '../src/lib/service/chat/impl/session-stream-unit-manager.service';
import {AgentFinishedNotification} from '../src/lib/manager/agent-finished-notification.manager';
import {SessionsApi} from '../src/lib/service/chat/impl/sessions-api.service';
import {MessagesService} from '../src/lib/service/chat/impl/messages.service';
import {DefaultChatService} from '../src/lib/service/chat/impl/chat.service';
import {ChatRepository} from '../src/lib/repository/chat/impl/chat.repository';
import {ChatConfigService} from '../src/lib/service/chat-config/impl/chat-config.service';
import {NativeChatComposer} from '@/components/chat/NativeChatComposer';
import {mockCalls, resetMockCalls} from '../test-utils/enriched-markdown-mock';
import {fakeServices} from '../test-utils/fake-services';
import {StreamTokenEstimator} from '@/lib/logic/chat/stream-token-estimator';

// —— mock 前缀变量（jest.mock 工厂只能引用 mock* 前缀标识符）——

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
const mockDispatch = jest.fn();
const mockSetOptions = jest.fn();
/** guard 注册的 beforeRemove handler 槽位（每次 effect 重跑覆盖为最新）。 */
const mockBeforeRemoveHandlers: ((event: {
    preventDefault: () => void;
    data: {action: unknown};
}) => void)[] = [];
let mockFocusInvoked = false;
const mockNavigation = {
    navigate: mockNavigate,
    goBack: mockGoBack,
    dispatch: mockDispatch,
    setOptions: mockSetOptions,
    addListener: (
        event: string,
        handler: (e: {preventDefault: () => void; data: {action: unknown}}) => void,
    ) => {
        if (event === 'beforeRemove') {
            mockBeforeRemoveHandlers[0] = handler;
        }
        return () => undefined;
    },
};

/** 草稿持久层的窄口：内存 Map 保证「写后读」一致（回填链路要重读草稿）。 */
const mockDraftJsonBySession = new Map<string, string | null>();
/** save 调用探针（beforeEach 重装；写盘断言面 = 它的入参 + 真源行读）。 */
let saveSpy: jest.Mock;

const mockRunAgentTurn = jest.fn(
    () => new Promise(() => undefined) as Promise<unknown>,
);

// —— 登记表槽的字面量假 deps（spec §10.2）——

// chatSessionsApi 薄委托的 sessions 假件：草稿读写口带内存 Map（回填链路要重读），
// updateByParams 的调用记录是「退出回填写盘 payload」的断言面。
// 草稿持久化已收敛到 Session 字段：水合读 queryById(...).composerDraftJson，落库写
// updateByParams({id, composerDraftJson})（旧 get/setComposerDraftJson 已退役）。
const mockSessionsDeps = {
    listByProject: jest.fn(async () => ({ok: true as const, value: [{id: 's1', title: 'S1', updatedAtMs: 1}]})),
    // 会话单查口已收敛 queryById（错误通道迁移后走 Result）；草稿水合经它读 composerDraftJson。
    queryById: jest.fn(async (id: string) => ({
        ok: true as const,
        value: {id, projectId: 'p1', composerDraftJson: mockDraftJsonBySession.get(id) ?? null},
    })),
    // 会话列表读口已收敛 queryByParams（useSessionList / sessions-api.listByProject 取用）。
    queryByParams: jest.fn(async () => ({ok: true as const, value: [{id: 's1', title: 'S1', updatedAtMs: 1}]})),
    // 草稿落库口：写内存 Map（回填链路重读）+ 记录调用（writtenDraftsForText 的断言面）。
    // 仅当 changes 带 composerDraftJson 自有键时才动 Map（改名等其它更新不冲掉草稿）。
    updateByParams: jest.fn(async (changes: {id: string; composerDraftJson?: string | null}) => {
        if ('composerDraftJson' in changes) {
            mockDraftJsonBySession.set(changes.id, changes.composerDraftJson ?? null);
        }
        return {ok: true as const, value: {id: changes.id}};
    }),
    rename: jest.fn(async () => ({ok: true as const, value: undefined})),
};
// chatMessages/manager 共用的消息读口假件（挂载链 tail 水合会取用）。
// 消息读口已收敛 queryByParams 单口（返回 Result 空集；旧 listBySession/Tail/Page 已退役）。
const mockMessagesDeps = {
    queryByParams: jest.fn(async () => ({ok: true as const, value: [] as unknown[]})),
};
// harness manager 的 eventBus（beforeEach 换新：RUN_* 事件订阅随 manager 重建）。
let mockEventBus = new SimpleEventBus();

let mockHarnessManager: SessionStreamUnitManager | undefined;

/** 声明式 params 构造 harness manager（对象装配拍板②：manager 七依赖改类内取值
 *  属性经登记表现取，harness 相应逐槽给替身；构造 params 只剩可选的持久层/估算器）。 */
function buildHarnessManager(): SessionStreamUnitManager {
    // R14：在途判定/受理/中止/写通/收尾收口核心——mock core run 单元服务（runRepository，
    // session-stream-unit-manager.service.test 的同名假件同形状）；中止登记表随
    // AgentAbortRegistry 收核心，端上不再持 registry。
    const runRepository = {
        isSessionRunActive: jest.fn((_sessionId: string) => false),
        canAcceptRun: jest.fn((_sessionId: string) => true),
        cancelRun: jest.fn(async (_sessionId: string) => ({ok: true as const, value: undefined})),
        acceptRun: jest.fn(),
        markRunStarted: jest.fn(),
        recordRunState: jest.fn(),
        writeThroughRunState: jest.fn(),
        flushRunState: jest.fn(),
        settleRunState: jest.fn(),
        forgetRunState: jest.fn(),
        hydrateRunStates: jest.fn(async () => ({interruptedRows: [], settledRows: []})),
        writeSessionFinalRate: jest.fn(),
    };
    fakeServices('eventBus', mockEventBus);
    fakeServices('runRepository', runRepository);
    fakeServices('sessions', mockSessionsDeps);
    fakeServices('projects', {getById: jest.fn(async () => ({ok: true as const, value: {id: 'p1', name: 'P1'}}))});
    fakeServices('messages', mockMessagesDeps);
    // run 入口住 agentRunManager 行（同层依赖整改②）：manager 经 .run(scope, content,
    // options) 触达——断言面保持打在 mockRunAgentTurn 上。
    fakeServices('agentRunManager', {run: mockRunAgentTurn});
    fakeServices('notifications', new AgentFinishedNotification());
    fakeServices('streamUnitTuning', {yieldQuantum: async () => undefined});
    fakeServices('tokenEstimatorFactory', {createForSession: () => StreamTokenEstimator.create(TOKEN_ESTIMATE_START_RATES)});
    const manager = new SessionStreamUnitManager();
    // harness 无持久层：显式放行水合（snapshot 可读）。
    manager.markHydrated();
    return manager;
}

jest.mock('@react-native-clipboard/clipboard', () => ({
    __esModule: true,
    default: {setString: jest.fn()},
}));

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
    useNavigation: () => mockNavigation,
    useIsFocused: () => true,
}));

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#000',
            surface: '#111',
            border: '#222',
            borderLight: '#333',
            text: '#fff',
            textSecondary: '#ccc',
            primary: '#08f',
            selection: '#08f55',
            danger: '#f33',
            tabBarBackground: '#000',
        },
    }),
}));

// 会话列表面板与行组件走 ui/theme 的 useTheme（spec Step 12 的新面板）。
jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: (
            jest.requireActual('@/ui/theme/tokens') as {
                lightTheme: Record<string, unknown>;
            }
        ).lightTheme,
    }),
}));

// 片6：provider 链（ChatTabProvider）的 agentActivity 与富文本偏好已切 registry
// 取件——按槽供替身：agentActivity isActive 恒 false、subscribe 返回退订函数；
// chatConfig 槽走真工厂（richText.read 经 uiPref 假件读 false，同旧 services
// mock 的富文本关语义；preferences.getLlmStreamEnabled 供发送决策链）。
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
}));

jest.mock('@/lib/hooks/common/useMobileScope', () => ({
    useMobileScope: () => ({
        projectId: 'p1',
        sessionId: 's1',
        setCurrentProject: jest.fn(async () => undefined),
        setCurrentSession: jest.fn(async () => undefined),
        refreshScope: jest.fn(async () => undefined),
    }),
}));

jest.mock('@/components/context/HeaderContext', () => ({
    useHeaderContext: () => ({setChat: jest.fn(), setStackOverride: jest.fn()}),
    useStackOverrideSetter: () => jest.fn(),
}));

// 对话面板与 ChatTabProvider 都从 ui/toast 的 useToast 取提示通道。
jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: jest.fn()}),
}));

jest.mock('@/components/app/novel-master-context', () => ({
    useNovelMaster: () => ({
        appUi: {get: jest.fn(async () => 'false')},
        richRenderEpoch: 0,
    }),
}));

jest.mock('@/lib/logic/chat/chat-agent-meta', () => {
    const actual = jest.requireActual('@/lib/logic/chat/chat-agent-meta') as Record<
        string,
        unknown
    >;
    return {
        ...actual,
        loadChatAgentMeta: jest.fn(async () => ({
            source: 'session',
            agentId: 'a1',
            agentName: 'Agent',
            modelLabel: 'Model',
            tokenLabel: '',
            hasDedicatedModel: false,
            modelSource: 'session',
        })),
    };
});

// hook 已切登记表取件（spec §10.4）：Container.get 接 fake-services 槽，
// chatPromptTokens / promptUpgrade 两槽承接树内取用（卸载 cleanup 会取 promptUpgrade）。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

// 旧「MessagesService 模块单例桥」已撤（树内 ChatStreamMetricsBarLive 等直引点在
// service-rules 迭代全部切 Container.get('chatMessages')，生产零直引）；MessagesService
// 是 registry 行构造的类，测试按真类 + 字面量假 deps 直构（见 beforeEach 槽重填）。

fakeServices('chatPromptTokens', {loadResilient: jest.fn(async () => ''), isAgentRunInFlight: jest.fn(() => false)});
fakeServices('promptUpgrade', {cancelDelay: jest.fn(), cancel: jest.fn()});
// projectService 槽（useChatTabScope 取件）：项目清单与变更通知。
fakeServices('projectService', {
    list: jest.fn(async () => [{id: 'p1', name: 'P1'}]),
    getById: jest.fn(async () => ({ok: true as const, value: {id: 'p1', name: 'P1'}})),
    subscribeChanges: jest.fn(() => () => undefined),
    create: jest.fn(async () => ({ok: true as const, value: {id: 'p-new', name: 'N'}})),
    rename: jest.fn(async () => ({ok: true as const, value: {id: 'p1', name: 'N'}})),
    copy: jest.fn(async () => ({ok: true as const, value: {id: 'p-copy', name: 'N'}})),
    deleteByIds: jest.fn(async () => ({ok: true as const, value: undefined})),
});
// sessionService 槽（useSessionList / useSessionActions 取件）：会话列表经 listByProject 拉取，
// 草稿读写与 mockSessionsDeps 共用同一份内存 Map。
fakeServices('sessionService', {
    ...mockSessionsDeps,
    listByProject: jest.fn(async () => ({ok: true as const, value: [{id: 's1', title: 'S1', updatedAtMs: 1}]})),
    activity: jest.fn(() => ({activeIds: new Set<string>(), interruptedIds: new Set<string>(), subscribe: () => () => undefined})),
    subscribeChanges: jest.fn(() => () => undefined),
    create: jest.fn(async () => ({ok: true as const, value: {id: 's-new', title: 'T'}})),
    copy: jest.fn(async () => ({ok: true as const, value: {id: 's-copy', title: 'T'}})),
    stop: jest.fn(() => true),
    delete: jest.fn(async () => ({ok: true as const, value: undefined})),
});
// eventService 槽（useChatTabScope / useSessionList 取件）：订阅项目/会话变化驱动清单重拉。
// 本套件不驱变化通知，给退订即弃的空订阅桩（active 恒 0）。
fakeServices('eventService', {
    subscribeProjectChanges: jest.fn(() => () => undefined),
    subscribeSessionChanges: jest.fn(() => () => undefined),
    subscribeTransfers: jest.fn(() => () => undefined),
    active: 0,
});
// vfsService 槽（useChatTabScope 取件）：本套件不点聊天链接，探测口给空结果桩。
fakeServices('vfsService', {ls: jest.fn(async () => ({ok: true as const, value: []})), tree: jest.fn(async () => ({ok: true as const, value: []}))});
// files 槽（files 行）：挂载期只建句柄不调方法（list/read 在使用时才走），给空壳工厂桩。
fakeServices('files', {sessionVfs: jest.fn(() => ({})), openWorkplace: jest.fn(() => ({}))});
// agentActivity 槽（ChatTabProvider 取件）：isActive 恒 false、subscribe 返回退订函数。
fakeServices('agentActivity', {isActive: () => false, subscribe: () => () => undefined});
// chatSessionsApi 槽：薄委托面走真工厂（草稿读写经 mockSessionsDeps，写盘调用
// 记录是回填断言面）；getCurrentModelId / resolveModelDisplayLabel 是树内 hook
// 已调用、impl 尚未真化的两个方法，先按调用面供桩（Result 形态，恒放行）。
fakeServices('chatSessionsApi', Object.assign(new SessionsApi(), {
    getCurrentModelId: jest.fn(async () => ({ok: true as const, value: 'openai/gpt-4o-mini'})),
    resolveModelDisplayLabel: jest.fn(async () => ({exists: true})),
}));
fakeServices('composerDraftService', composerDraftCoreService);
// chat 槽（service-rules 新行）：真类 + 真 ChatRepository（依赖改类内取值属性后
// 零参构造；核心 ChatParts/扫描单例是纯零件，jest 可加载；resolveSessionAgentMeta
// 的 agentRegistry 依赖走核心行——本套件断言面只触 isPlainUserText 一类纯判定，
// 不触达）。
fakeServices('chatRepository', new ChatRepository());
fakeServices('chat', new DefaultChatService());
// chatConfig 槽：真工厂零参构造 + 字面量假 deps 槽——richText.read 走 uiPref 假件
// 读 false（富文本关，同旧 services mock 语义）；preferences.getLlmStreamEnabled 恒 true。
fakeServices('preferences', {getLlmStreamEnabled: async () => ({ok: true as const, value: true})});
fakeServices('compactionConditionsRepository', {});
fakeServices('uiPrefRepository', {readBoolPref: jest.fn(async () => false), writeBoolPref: jest.fn(async () => ({ok: true as const, value: undefined}))});
fakeServices('chatConfig', new ChatConfigService());
jest.mock('@/lib/repository/ui-pref/impl/ui-pref.repository', () => ({
    UiPrefRepository: {
        ...jest.requireActual<Record<string, unknown>>('@/lib/repository/ui-pref/impl/ui-pref.repository'),
        readBoolPref: jest.fn(async () => false),
    },
}));

// 引擎开关已退役成「读一次、值丢弃」窄口，文件改名 chat-transcript-engine.service：
// 替身只保留新端口面（read/default，恒 webview），旧 legacy 函数名已不存在。
jest.mock('@/lib/service/chat/impl/chat-transcript-engine.service', () => ({
    ChatTranscriptEngine: {
        default: () => 'webview',
        read: jest.fn(async () => 'webview'),
    },
}));

// 树内已切 registry 取件（Container.get('projectComposerStatus')）：按槽供替身（spec §10.4）。
fakeServices('projectComposerStatus', {forSession: jest.fn(async () => [])});

// 批注并入整份草稿持久化：annotateDraft 槽给手机端薄类实例（类内取值属性现取
// annotateDraftRepository 行），仓储行给真类（零参构造，经核心 composerDraftService
// 行读整份草稿的 annotates——核心行已在本文件 beforeEach 注入内存替身）。
fakeServices('annotateDraftRepository', new (require('@/lib/repository/annotate-draft/impl/annotate-draft.repository').AnnotateDraftRepository)());
fakeServices('annotateDraft', new (require('../src/lib/service/chat/impl/annotate-draft.service').AnnotateDraftService)());

jest.mock('@/lib/errors/format-error', () => {
    const legacy = {
    formatError: (err: unknown) => String(err),
};
    return {...legacy, FormatError: {format: legacy.formatError}};
});

jest.mock('@/components/chrome/AppHeader', () => ({AppHeader: () => null}));
jest.mock('@/components/chat/ChatMetaBar', () => ({ChatMetaBar: () => null}));
jest.mock('@/ui/sheet/BottomSheetMenu', () => ({
    BottomSheetMenu: () => null,
}));
jest.mock('@/components/projects/ProjectDrawer', () => ({
    ProjectDrawer: () => null,
}));
jest.mock('@/components/provider/ModelPickerModal', () => ({
    ModelPickerModal: () => null,
}));
// mock 与 types.ts 的 VfsFileManagerController 同形：WorkspaceVfsBrowser 挂载即在
// effect 里直读 handle.toolbar / handle.batch（Step 11 扩的形状），缺字段会 TypeError。
jest.mock('@/lib/hooks/vfs/useVfsFileManager', () => {
    const toolbar = {busy: false, canSelect: true, enterBatch: () => undefined, moreMenu: null};
    const batchModel = {active: false, count: 0, canMove: false, allSelected: false, move: () => undefined, remove: () => undefined, selectAll: () => undefined, exit: () => undefined};
    return {
        useVfsFileManager: () => ({
            scope: {kind: 'project', projectId: 'p1'},
            toolbar,
            transfer: null,
            batch: {active: false, selectedIds: new Set(), selectedCount: 0, allSelected: false, canSelect: true, movePickerOpen: false, exit: () => undefined, toggle: () => undefined, selectAll: () => undefined, enterBatch: () => undefined, longPress: () => undefined, isSelected: () => false, setMovePickerOpen: () => undefined},
            rows: [],
            loading: false,
            currentPath: '/',
            rootPath: '/',
            pathText: '/',
            crumbs: [],
            goTo: () => undefined,
            canGoUp: false,
            readOnly: false,
            hasWorkplace: false,
            pathLabel: undefined,
            menuPath: null,
            menuRow: undefined,
            importSheetTarget: null,
            dirRuleOpen: false,
            dirRuleInitial: undefined,
            prompt: null,
            confirm: null,
            movePickerBlockedPaths: [],
            pull: null,
            push: null,
            handle: {canGoUp: () => false, goUp: () => undefined, reload: async () => undefined, toolbar, batch: batchModel},
            actions: {onGoUp: () => undefined, onOpenDir: () => undefined, onOpenFile: () => undefined, onRowToggle: () => undefined, onRowLongPress: () => undefined, onRowMenuOpen: () => undefined, onEntityMenuSelect: () => undefined, onImportSheetOpen: () => undefined, onImportFormSelect: () => undefined, onBatchDelete: () => undefined, onBatchMoveOpen: () => undefined, onMovePickerClose: () => undefined, onMovePickerConfirm: () => undefined, onDirRuleClose: () => undefined, onDirRuleSave: async () => undefined, onPromptCancel: () => undefined, onPromptSubmit: () => undefined, onConfirmAccept: () => undefined, onConfirmCancel: () => undefined, onMenuClose: () => undefined, onImportSheetClose: () => undefined},
        }),
    };
});
jest.mock('@/components/vfs/VfsFileManager', () => ({
    VfsFileManager: () => null,
}));
jest.mock('@/ui/segmented-control/SegmentedControl', () => ({
    SegmentedControl: () => null,
}));
jest.mock('@/ui/dialog/TextPromptModal', () => ({
    TextPromptModal: () => null,
}));
jest.mock('@/components/vfs/FileReferencePicker', () => ({
    FileReferencePicker: () => null,
}));
jest.mock('@/components/skills/SkillPicker', () => ({
    SkillPicker: () => null,
}));

(global as any).__DEV__ = false;

import {ChatTabScreen} from '@/screens/chat/ChatTabScreen';
import {CoreServices} from '@novel-master/core/registry';
import {createMemoryComposerDraftService, type MemoryComposerDraftService} from '../test-utils/memory-composer-draft';

// 草稿真源换核心 ComposerDraftService（批注并入整份草稿持久化）：套件注入内存替身，
// chatSessionsApi 真工厂的草稿四口经它读写；写盘断言面换成 save 调用记录 + 真源行读。
const composerDraftCoreService: MemoryComposerDraftService = createMemoryComposerDraftService();
import {promptEditorOnSavedSlot} from '@/lib/hooks/prompt/prompt-editor-callback';

/**
 * 树里的原生 dock 组件实例（props 即面板 → composer 的全量接线面）。
 *
 * 用 `type` 判等而非 testID：`native-composer-dock` 在根 View 与组件元素上
 * 双双可见（findByProps 会先命中组件 fiber，拿不到 props 消费面）。
 */
function findComposerDock(
    root: TestRenderer.ReactTestInstance,
): TestRenderer.ReactTestInstance {
    const dock = root.findAll(n => n.type === NativeChatComposer);
    if (dock.length === 0) {
        throw new Error('NativeChatComposer 未渲染');
    }
    return dock[0]!;
}

/** 打字：面板 `onComposerChangeText` 直连 controller（落草稿 + text 镜像）。 */
function typeComposerText(
    root: TestRenderer.ReactTestInstance,
    text: string,
): void {
    act(() => {
        findComposerDock(root).props.onComposerChangeText(text);
    });
}

/**
 * ⛶ 点击：toolbar 的 fullscreen Pressable（D5/K 组）。
 *
 * 按钮可用性（`fullscreenEnabled` = ChatTabScreen 注入了 ⛶ 回调）是既有通路，
 * 这里同时锁「按钮触发 → onDockAction('fullscreen') → controller 转发」整段。
 */
function pressFullscreen(root: TestRenderer.ReactTestInstance): void {
    const button = root.findAll(n => n.props?.testID === 'composer-fullscreen');
    if (button.length === 0) {
        throw new Error('⛶ 全屏按钮（composer-fullscreen）未渲染');
    }
    act(() => {
        button[0]!.props.onPress();
    });
}

/** 冲净 effect 与异步批（real timers）。 */
async function flush(): Promise<void> {
    await act(async () => {
        await new Promise<void>(resolve => {
            setTimeout(resolve, 0);
        });
    });
}

/**
 * 进会话（回滚 SPA 化后：会话列表回到 RN 侧）。
 *
 * 断的还是同一条链——RN 会话行点击 → onOpenConversation → 宿主状态机 →
 * 切到对话子视图（对话面板随之条件挂载）。
 */
async function enterConversation(
    tree: TestRenderer.ReactTestRenderer,
): Promise<void> {
    const sessionCard = tree.root
        .findAll(n => typeof n.props?.onPress === 'function')
        .find(n => {
            const selfText =
                typeof n.props?.children === 'string' &&
                n.props.children.includes('S1');
            if (selfText) {
                return true;
            }
            return (
                n.findAll(
                    d =>
                        typeof d.props?.children === 'string' &&
                        d.props.children.includes('S1'),
                ).length > 0
            );
        });
    if (sessionCard == null) {
        throw new Error('会话行（S1）未渲染');
    }
    await act(async () => {
        sessionCard.props.onPress();
    });
    await flush();
}

/** 同排工具按钮（@ / $ / ⛶）的展平样式，用于断言「风格一致」。 */
function flattenedStyle(node: TestRenderer.ReactTestInstance): ViewStyle {
    return StyleSheet.flatten(node.props.style) as ViewStyle;
}

describe('T-FS2/T-FS3 全屏编辑链（ChatTabScreen → 面板 → NativeChatComposer）', () => {
    const mountedTrees: TestRenderer.ReactTestRenderer[] = [];

    /** 挂载 ChatTabScreen 并进入会话子视图（真实面板 + 真实原生 composer）。 */
    async function mountConversation(): Promise<TestRenderer.ReactTestRenderer> {
        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(<ChatTabScreen />);
        });
        mountedTrees.push(tree);
        await enterConversation(tree);
        return tree;
    }

    beforeEach(() => {
        mockFocusInvoked = false;
        mockNavigate.mockClear();
        mockGoBack.mockClear();
        mockBeforeRemoveHandlers.length = 0;
        mockDraftJsonBySession.clear();
        CoreServices.install({composerDraftService: composerDraftCoreService});
        composerDraftCoreService.drafts.clear();
        saveSpy = jest.spyOn(composerDraftCoreService, 'save');
        resetMockCalls();
        // 模块级回调不留残留（各用例自行 set）。
        promptEditorOnSavedSlot.take();
        mockHarnessManager?.dispose();
        mockEventBus = new SimpleEventBus();
        mockHarnessManager = buildHarnessManager();
        // chatMessages 槽重填（依赖本用例的 harness manager）：真类零参构造，五个
        // 依赖槽逐名给字面量假件，streamUnits() 投影 harness manager（spec §10.2；
        // 对象装配拍板②后 MessagesService 依赖全部经类内取值属性现取，构造期
        // 不再收 deps——messages/mcpService 槽已在 buildHarnessManager 填过）。
        fakeServices('sessionStreamUnitManager', mockHarnessManager);
        fakeServices('compactionRepository', {cancelManualCompaction: () => undefined});
        fakeServices('manualCompactionManager', {run: async () => ({kind: 'completed' as const, value: {ok: true}})});
        fakeServices('mcpService', {connectUnconnected: async () => undefined});
        fakeServices('chatMessages', new MessagesService());
    });

    afterEach(async () => {
        for (const tree of mountedTrees.splice(0)) {
            await act(async () => {
                tree.unmount();
            });
        }
        mockHarnessManager?.dispose();
        mockHarnessManager = undefined;
    });

    it('T-FS2: ⛶ 点击经 onDockAction.fullscreen 带当前文本跳全屏编辑页（composer 变体）', async () => {
        const tree = await mountConversation();

        // 打字经组件 onComposerChangeText 直连 controller 文本态（落草稿）。
        typeComposerText(tree.root, '当前的草稿文本');
        await flush();

        pressFullscreen(tree.root);
        // 读草稿异步化（readComposerDraft 经真源）后 navigate 落在微任务里，先排空再断言。
        await flush();

        // 复用 PromptEditor（与智能体配置同一屏同一组件），变体决定「无保存、退出回填」。
        // projectId/sessionId 是 @/$ tag typeahead/选择器的 scope（纯数据，可序列化）。
        expect(mockNavigate).toHaveBeenCalledWith('PromptEditor', {
            title: '编辑消息',
            initialText: '当前的草稿文本',
            variant: 'composer',
            projectId: 'p1',
            sessionId: 's1',
            // D10：进屏前草稿的确认区间随路由带入（打字路径已落 `[]` = 确认无胶囊）。
            tokenRanges: [],
        });
        // 回调走模块级存取（不可序列化，不进路由参数），未消费前只有 set 的这一次。
        expect(typeof promptEditorOnSavedSlot.take()).toBe('function');
    });

    /**
   * F-A10 落点③（进全屏前的最后一道自愈）：草稿里带着旧格式/半截区间时，
   * 路由参数必须只剩合法胶囊。基准是 **remap 后的 payload.text**，不是 entryDraft.text。
   */
    it('T-FS2b: 进全屏前按 payload.text 逐条校验区间，旧格式半截胶囊被滤空', async () => {
        const tree = await mountConversation();
        // 先让 controller 文本与草稿文本一致（打字路径落草稿），再覆盖出坏区间——
        // 否则 remap 会因「编辑区相交」直接摘空，断的就不是这道 filter 了。
        typeComposerText(tree.root, '$技能尾追');
        await flush();
        composerDraftCoreService.drafts.set('s1', {
            text: '$技能尾追',
            attachments: [],
            annotates: [],
            tokenRanges: [{start: 0, end: 5}],
        });

        pressFullscreen(tree.root);
        await flush();

        expect(mockNavigate).toHaveBeenCalledWith(
            'PromptEditor',
            expect.objectContaining({tokenRanges: []}),
        );
    });

    it('T-FS2c: 草稿文本与 payload 不一致时按 remap 后的区间带入（基准不能取旧草稿文本）', async () => {
        const tree = await mountConversation();
        typeComposerText(tree.root, '$技能$');
        await flush();
        // 旧草稿多一个前缀字符 → remap 把 [{1,5}] 平移到 [{0,4}]，在 payload.text 上合法。
        composerDraftCoreService.drafts.set('s1', {
            text: 'x$技能$',
            attachments: [],
            annotates: [],
            tokenRanges: [{start: 1, end: 5}],
        });

        pressFullscreen(tree.root);
        await flush();

        expect(mockNavigate).toHaveBeenCalledWith(
            'PromptEditor',
            expect.objectContaining({tokenRanges: [{start: 0, end: 4}]}),
        );
    });

    it('T-FS3: 退出即回填 —— 写会话草稿并 bump 令牌，水化链经 M7 ref.setText 回填输入框', async () => {
        const tree = await mountConversation();
        typeComposerText(tree.root, '全屏前文本');
        await flush();

        // 只看进全屏之后输入组件收到的写入（打字路径不产生 setValue，M6）。
        resetMockCalls();
        pressFullscreen(tree.root);
        const onExit = promptEditorOnSavedSlot.take();
        expect(onExit).not.toBeNull();

        // 全屏屏卸载（返回/手势）时把当拍草稿交回：草稿 store 更新 + 令牌 bump。
        await act(async () => {
            onExit!('全屏改完的文本');
        });
        await flush();

        expect(composerDraftCoreService.drafts.get('s1')?.text).toBe('全屏改完的文本');
        // controller 从草稿重读（draftRestoreToken bump → 水化链）→ 外部文本真变 →
        // M7 命令式通道 ref.setText → 输入组件 setValue（合成 markdown；无 token 时
        // 与明文同形）。旧「宿主下行 setText」桥消息已随 D4b 退役，断言面换到
        // mock 输入组件的调用记录。
        expect(mockCalls.setValue).toContain('全屏改完的文本');
    });

    /**
   * 取「正文为 text」的写盘 payload（按调用顺序）。
   *
   * 退出回填的写盘是同步发生的（落库 mock 先于任何 await 被调用），随后的
   * 水化兜底写回会排在后面——所以 `[0]` 就是退出回填本身的 payload，用来
   * 断言「回填当时写了什么」，不被后续固化覆盖。
   */
    function writtenDraftsForText(text: string): {
        text: string;
        tokenRanges?: unknown;
    }[] {
        return (
            saveSpy.mock.calls as unknown as [
                string,
                {text: string; tokenRanges?: unknown},
            ][]
        )
            .map(([, input]) => input)
            .filter(payload => payload.text === text);
    }

    it('T-CA8: 全屏退出回填按旧草稿 remap 保真写入 tokenRanges', async () => {
        // 带确认胶囊的草稿：`$技能$` 是新格式确认胶囊（终止符计入区间，[{0,4}]）。
        composerDraftCoreService.drafts.set('s1', {
            text: '$技能$',
            attachments: [],
            annotates: [],
            tokenRanges: [{start: 0, end: 4}],
        });
        const tree = await mountConversation();
        await flush();
        expect(composerDraftCoreService.drafts.get('s1')?.text).toBe('$技能$');
        expect(composerDraftCoreService.drafts.get('s1')?.tokenRanges).toEqual([
            {start: 0, end: 4},
        ]);

        resetMockCalls();
        pressFullscreen(tree.root);
        const onExit = promptEditorOnSavedSlot.take();
        expect(onExit).not.toBeNull();

        // 全屏里在胶囊前插入两个字符：remap 语义=整体右移，区间保真（不丢、不扩）。
        await act(async () => {
            onExit!('前缀$技能$');
        });
        await flush();

        // 回填**当时**的 payload 就带 remap 值（不是靠后续水化兜底扫描补出来的）。
        const written = writtenDraftsForText('前缀$技能$');
        expect(written.length).toBeGreaterThan(0);
        expect(written[0]!.tokenRanges).toEqual([{start: 2, end: 6}]);

        expect(composerDraftCoreService.drafts.get('s1')?.text).toBe('前缀$技能$');
        expect(composerDraftCoreService.drafts.get('s1')?.tokenRanges).toEqual([{start: 2, end: 6}]);
        expect(composerDraftCoreService.drafts.get('s1')?.tokenRanges).toEqual([
            {start: 2, end: 6},
        ]);
    });

    it('T-CA8: 全屏里在胶囊后尾追 → 回填 remap 不升格（区间保持，不并入尾追文本）', async () => {
        composerDraftCoreService.drafts.set('s1', {
            text: '$技能$',
            attachments: [],
            annotates: [],
            tokenRanges: [{start: 0, end: 4}],
        });
        const tree = await mountConversation();
        await flush();

        resetMockCalls();
        pressFullscreen(tree.root);
        const onExit = promptEditorOnSavedSlot.take();
        expect(onExit).not.toBeNull();

        // `$技能$尾追`：尾追落在区间右缘之外，remap 必须保持 [{0,4}]
        // （终止符让兜底正则也不再吞尾追，两条路径同口径）。
        await act(async () => {
            onExit!('$技能$尾追');
        });
        await flush();

        const written = writtenDraftsForText('$技能$尾追');
        expect(written.length).toBeGreaterThan(0);
        expect(written[0]!.tokenRanges).toEqual([{start: 0, end: 4}]);

        expect(composerDraftCoreService.drafts.get('s1')?.tokenRanges).toEqual([
            {start: 0, end: 4},
        ]);
        expect(composerDraftCoreService.drafts.get('s1')?.tokenRanges).toEqual([
            {start: 0, end: 4},
        ]);
    });

    it('T-CA8: 旧草稿无 tokenRanges → 回填 payload 无该字段（undefined 而非 []）', async () => {
        // 空草稿（无缓存、无 DB 行）→ 旧语义的「无 ranges」。
        const tree = await mountConversation();
        pressFullscreen(tree.root);
        const onExit = promptEditorOnSavedSlot.take();
        expect(onExit).not.toBeNull();

        await act(async () => {
            onExit!('$技能');
        });

        // 退出回填本身不预处理：ranges undefined 原样进 save 入参（不做扫描升格）。
        const writes = writtenDraftsForText('$技能');
        expect(writes.length).toBeGreaterThan(0);
        expect(writes[0]!.tokenRanges).toBeUndefined();

        // 回填不预处理：水化链随后兜底扫描一次并写回固化；旧格式明文
        // `$技能`（无尾终止符）在新正则下不再命中，扫描结果为 `[]`（确认无胶囊）。
        await flush();
        expect(composerDraftCoreService.drafts.get('s1')?.tokenRanges).toEqual([]);
    });
});
