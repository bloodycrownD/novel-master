/**
 * T-S14：会话详情页手动压缩的真实取消入口（signal-abort-scope Step 14）。
 *
 * 详情页压缩入口此前只有「确认开始压缩」，压缩跑起来后没有取消入口；八期在
 * runManualCompaction 接了 scope / ABORT_KEY.compaction 后，本套件钉住：
 * - 压缩在途时压缩卡片就地换成「取消压缩」入口，点击经核心取消成员
 *   cancelManualCompaction 派发（R21/R14：ABORT_KEY.compaction 登记与 abort
 *   派发随编排收进核心，登记表两端不再持有——scope 配对由核心内部保证）；
 * - 取消 Outcome（cancelled）被调用方收掉（不产生 unhandled rejection），只留
 *   「已取消压缩」提示、不弹错误 toast，在途状态复位（卡片回到常态）；
 * - 成功语义不变（「已压缩」+ session-transcript-changed 广播）。
 *
 * unhandled rejection 的检测口径：本仓 Jest 环境下 vm 内 promise 不触发
 * process 级 `unhandledRejection` 监听（已用探针验证），但 Jest 自己会把
 * 未处理的 rejection 直接判该用例失败。因此断言方式为「取消出口的收场分支
 * 确实执行」（只有 cancelled Outcome 被同步接住才会走到「已取消压缩」提示），
 * 变异验证：把调用侧的收场分支去掉后本条用例立即变红。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';

const mockSessionsGet = jest.fn(async () => ({
    ok: true as const,
    value: {id: 's1', title: '我的会话'},
}));
const mockSessionsRename = jest.fn(async () => undefined);
const mockSessionsGetSessionAgentConfig = jest.fn(async () => ({ok: true as const, value: {agentId: 'workspace-agent'}}));
const mockSessionsUpdateSessionAgentConfig = jest.fn(async () => ({agentId: 'workspace-agent'}));
const mockStateGetCurrentAgentId = jest.fn(async () => ({ok: true as const, value: 'workspace-agent'}));
const mockStateGetCurrentModelId = jest.fn(async () => ({ok: true as const, value: 'model-ws'}));
const mockStateSetCurrentModelId = jest.fn(async () => undefined);
const mockStateSetCurrentAgentId = jest.fn(async () => undefined);
const mockEffectiveSkills = jest.fn(async () => []);
const mockLoadChatAgentMeta = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockShowToast = jest.fn();
// core 压缩执行服务的桩（R21：runManualCompaction/cancelManualCompaction 成员；
// 深度读取与 runCompaction 编排收进核心，壳侧经这一组桩驱动在途/取消/成功三态）。
const mockRunManualCompaction = jest.fn();
const mockCancelManualCompaction = jest.fn();
// beforeEach 默认挂起的在途压缩收口（用例按需放行 Outcome；null = 尚无在途轮）。
let releaseRun: ((outcome: {kind: 'completed'; value: {ok: boolean}} | {kind: 'cancelled'}) => void) | null = null;

const mockRuntime = {
    messages: {listBySession: jest.fn()},
    sessions: {
        get: mockSessionsGet,
        rename: mockSessionsRename,
        getSessionAgentConfig: mockSessionsGetSessionAgentConfig,
        updateSessionAgentConfig: mockSessionsUpdateSessionAgentConfig,
    },
    state: {
        getCurrentAgentId: mockStateGetCurrentAgentId,
        getCurrentModelId: mockStateGetCurrentModelId,
        setCurrentModelId: mockStateSetCurrentModelId,
        setCurrentAgentId: mockStateSetCurrentAgentId,
    },
    skills: () => ({effectiveSkills: mockEffectiveSkills}),
};

// 树内组件已切 registry 取件（spec §10.4）：屏幕经 fake-services 槽取件——
// chatMessages 槽走真工厂 + 真手动压缩编排（字面量假 deps，见下方填槽处），
// 取消/压缩断言面仍打在真实 abortRegistry 注册链上。

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#fff',
            surface: '#f5f5f5',
            text: '#111',
            textSecondary: '#666',
            textTertiary: '#999',
            border: '#ddd',
            borderLight: '#eee',
            primary: '#007aff',
            danger: '#f00',
        },
    }),
}))

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#fff',
            surface: '#f5f5f5',
            text: '#111',
            textSecondary: '#666',
            textTertiary: '#999',
            border: '#ddd',
            borderLight: '#eee',
            primary: '#007aff',
            danger: '#f00',
        },
    }),
}));

jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

jest.mock('@/lib/errors/toast-message', () => {
    const legacy = {
    toastMessage: (title: string, err?: unknown) => (err === undefined ? title : `${title}:${String(err)}`),
};
    return {...legacy, ToastMessage: {toast: legacy.toastMessage}};
});

jest.mock('@/lib/logic/chat/chat-agent-meta', () => {
    const legacy = {
    loadChatAgentMeta: (...args: unknown[]) => mockLoadChatAgentMeta(...args),
    isAgentLocked: (agentMeta: {source?: string} | undefined) => agentMeta == null,
    isAgentDeleted: (agentMeta: {source?: string} | undefined) => agentMeta != null && agentMeta.source === 'none',
    isModelLocked: () => false,
    AGENT_LOCK_TOAST_STATEMENT: '智能体信息加载中，请稍候再试',
    AGENT_RESELECT_HINT: '智能体已删除 · 点击重选',
    MODEL_LOCK_TOAST: '当前智能体已锁定模型，会话内无法覆盖',
};
    return {...legacy, ChatAgentMeta: {load: legacy.loadChatAgentMeta, isLocked: legacy.isAgentLocked, isModelLocked: legacy.isModelLocked, isDeleted: legacy.isAgentDeleted}};
});

// 树内组件已切 registry 取件（spec §10.4）：Container.get 接 fake-services 槽。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

import {fakeServices} from '../test-utils/fake-services';
import {MessagesService} from '@/lib/service/chat/impl/messages.service';
import {ManualCompactionManager as MobileManualCompactionManager} from '@/lib/manager/manual-compaction.manager';

// agentActivity 槽同语义返回 false（旧 services holder mock 的 isActive 替身）。
fakeServices('agentActivity', {isActive: () => false, subscribe: () => () => undefined});
// sessionService 槽：详情页压缩入口按「本会话是否有进行中的 run」拦截（hasActiveRun）。
const mockHasActiveRun = jest.fn((_sessionId: string) => false);
fakeServices('sessionService', {hasActiveRun: mockHasActiveRun});
// chatSessionsApi 槽：load() 首屏读 get / loadAgentMeta（同一组 jest.fn）。
fakeServices('chatSessionsApi', {get: mockSessionsGet, rename: mockSessionsRename, loadAgentMeta: mockLoadChatAgentMeta});
// chatMessages 槽：对象装配后服务/管理器无构造参数，依赖拆槽——真 MessagesService +
// 手机端 ManualCompactionManager（Outcome 映射壳），core 压缩执行服务收一组模块级桩
// （compactionRepository 槽）——取消/成功断言面仍打在 cancelManualCompaction 派发与
// cancelled Outcome 收场上。
fakeServices('messages', mockRuntime.messages);
fakeServices('compactionRepository', {runManualCompaction: mockRunManualCompaction, cancelManualCompaction: mockCancelManualCompaction});
fakeServices('manualCompactionManager', new MobileManualCompactionManager());
fakeServices('mcpConfigRepository', {connectionManager: {connectUnconnected: async () => undefined}});
fakeServices('sessionStreamUnitManager', {});
fakeServices('chatMessages', new MessagesService());

// 树内已切 registry 取件（Container.get('projectComposerStatus')）：按槽供静默桩（spec §10.4）。
fakeServices('projectComposerStatus', {refreshAfterFloorOrCompaction: jest.fn(async () => undefined)});

jest.mock('@/components/agents/AgentPickerModal', () => {
    const ReactModule = require('react');
    return {AgentPickerModal: (props: {visible: boolean}) => ReactModule.createElement('View', {testID: 'agent-picker-modal', visible: String(props.visible)})};
});

jest.mock('@/components/provider/ModelPickerModal', () => {
    const ReactModule = require('react');
    return {ModelPickerModal: (props: {visible: boolean}) => ReactModule.createElement('View', {testID: 'model-picker-modal', visible: String(props.visible)})};
});

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
jest.mock('@react-navigation/native', () => ({
    useRoute: () => ({params: {projectId: 'p1', sessionId: 's1'}}),
    useNavigation: () => ({navigate: mockNavigate, goBack: mockGoBack}),
    useFocusEffect: () => undefined,
}));

// 确认弹窗桥替身：自动按「压缩」（确认位）收场——被测的是压缩在途的取消入口，不是确认框本身。
const mockAppConfirm = jest.fn<(...args: unknown[]) => Promise<unknown>>();
jest.mock('@/lib/app-confirm', () => ({
    AppConfirm: {confirm: (...args: unknown[]) => mockAppConfirm(...args)},
}));

jest.mock('react-native', () => {
    const RnReact = require('react');
    return {
        ScrollView: ({children, testID}: {children?: React.ReactNode; testID?: string}) => RnReact.createElement('View', {testID}, children),
        TextInput: (props: Record<string, unknown>) => RnReact.createElement('TextInput', props),
        Pressable: (props: {children?: React.ReactNode; onPress?: () => void; accessibilityLabel?: string; testID?: string}) =>
            RnReact.createElement('View', {testID: props.testID ?? props.accessibilityLabel, onPress: props.onPress}, props.children),
        StyleSheet: {create: (s: object) => s, hairlineWidth: 1},
        Platform: {OS: 'ios'},
        Text: ({children, testID}: {children?: React.ReactNode; testID?: string}) => RnReact.createElement('Text', {testID}, children),
        View: ({children, testID}: {children?: React.ReactNode; testID?: string}) => RnReact.createElement('View', {testID}, children),
        DeviceEventEmitter: {emit: jest.fn()},
        // 片5：屏幕引 SessionsApi → sessions.service → SessionLifecycleManager →
        // agent-finished-notification（模块顶层注册 AppState 监听），桩同签名空实现。
        AppState: {addEventListener: jest.fn(() => ({remove: jest.fn()}))},
    };
});

import {SessionDetailScreen} from '@/screens/chat/SessionDetailScreen';
import type {ChatAgentMeta} from '@/lib/logic/chat/chat-agent-meta';

function meta(): ChatAgentMeta {
    return {
        source: 'session',
        agentId: 'agent-a',
        agentName: 'Alpha',
        modelLabel: 'Model-1',
        tokenLabel: '',
        hasDedicatedModel: false,
        modelSource: 'session',
    };
}

function deferred<T>(): {promise: Promise<T>; resolve: (value: T) => void} {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(res => {
        resolve = res;
    });
    return {promise, resolve};
}

function flushPromises(): Promise<void> {
    return new Promise(resolve => setImmediate(resolve));
}

describe('SessionDetailScreen 手动压缩取消入口（T-S14）', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockAppConfirm.mockResolvedValue('confirm');
        mockSessionsGet.mockResolvedValue({ok: true, value: {id: 's1', title: '我的会话'}});
        mockLoadChatAgentMeta.mockResolvedValue({ok: true, value: meta()});
        // 默认挂起：压缩在真实链路是长任务（确认后进入在途），用例各自放行收场节奏。
        releaseRun = null;
        mockRunManualCompaction.mockImplementation(() => new Promise(resolve => {
            releaseRun = resolve as never;
        }));
    });

    afterEach(() => {
        jest.restoreAllMocks();
        mockHasActiveRun.mockReset();
        mockHasActiveRun.mockReturnValue(false);
    });

    it('T-S14-6：只有本会话有进行中的 run 才拒压缩，别的会话在跑不拦', async () => {
        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(<SessionDetailScreen />);
            await flushPromises();
        });

        // 本会话在跑：拦截并提示，不弹确认框。
        mockHasActiveRun.mockReturnValue(true);
        await act(async () => {
            tree.root.findByProps({testID: 'compact-row'}).props.onPress();
            await flushPromises();
        });
        expect(mockHasActiveRun).toHaveBeenCalledWith('s1');
        expect(mockShowToast).toHaveBeenCalledTimes(1);
        expect(mockAppConfirm).not.toHaveBeenCalled();

        // 只有别的会话在跑：不拦，照常弹确认框。
        mockShowToast.mockClear();
        mockHasActiveRun.mockImplementation(id => id !== 's1');
        await act(async () => {
            tree.root.findByProps({testID: 'compact-row'}).props.onPress();
            await flushPromises();
        });
        expect(mockShowToast).not.toHaveBeenCalled();
        expect(mockAppConfirm).toHaveBeenCalledTimes(1);
    });

    it('T-S14-4：压缩在途卡片就地换成取消入口，取消经核心取消成员派发、无 unhandled rejection 且状态复位', async () => {
        // R21/R14 取消编排进核心：ABORT_KEY.compaction 登记与 abort 派发的 scope
        // 配对由 core runManualCompaction ↔ cancelManualCompaction 内部保证。
        // 壳侧牙齿：取消入口点击 → cancelManualCompaction(sessionId) 派发 →
        // 编排以 cancelled Outcome 收场 → 取消尾巴只吐「已取消压缩」并复位。
        const inFlight = deferred<{kind: 'cancelled'}>();
        mockRunManualCompaction.mockReturnValue(inFlight.promise);
        mockCancelManualCompaction.mockImplementation(() => {
            // 核心取消成员命中登记 scope → 编排以 cancelled Outcome 收场
            // （复刻真链路：abort 派发 → 检查点 AbortError → 编排翻 cancelled）。
            inFlight.resolve({kind: 'cancelled'});
        });

        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(<SessionDetailScreen />);
            await flushPromises();
        });

        // 点压缩卡片 → 确认框（mock 自动确认）→ 进入在途态。
        await act(async () => {
            tree.root.findByProps({testID: 'compact-row'}).props.onPress();
            await flushPromises();
        });
        expect(mockRunManualCompaction).toHaveBeenCalledWith({projectId: 'p1', sessionId: 's1'});

        // 在途：常态卡片收起，同一位置换成取消入口。
        // （RN mock 里 Pressable 与它渲染出的宿主 View 都带 testID，命中数 > 0 即可。）
        expect(tree.root.findAllByProps({testID: 'compact-row'})).toHaveLength(0);
        const cancelRows = tree.root.findAllByProps({testID: 'compact-cancel-row'});
        expect(cancelRows.length).toBeGreaterThan(0);
        const cancelRow = cancelRows[0]!;
        const jsonInFlight = JSON.stringify(tree.toJSON());
        expect(jsonInFlight).toContain('正在压缩…');
        expect(jsonInFlight).toContain('取消');

        // 点取消入口 → 经核心取消成员派发到本会话的登记 scope。
        await act(async () => {
            cancelRow.props.onPress();
            await flushPromises();
        });
        expect(mockCancelManualCompaction).toHaveBeenCalledWith('s1');

        // 取消 Outcome 到达 → 取消尾巴（onFinally 收场、边界不外抛）。
        await act(async () => {
            await flushPromises();
            await flushPromises();
            await flushPromises();
        });

        expect(mockShowToast).toHaveBeenCalledWith('已取消压缩');
        // 取消不是失败：不弹错误 toast。
        expect(mockShowToast.mock.calls.some(([message]) => String(message).includes('压缩失败'))).toBe(false);
        // 「已取消压缩」只可能由 cancelled Outcome 的收场分支吐出——这条断言即证明
        // 取消 Outcome 被同步接住（漏收场时 Jest 会直接判本用例失败）。
        await flushPromises();
        // 状态复位：取消入口收起，压缩卡片回到常态。
        expect(tree.root.findAllByProps({testID: 'compact-cancel-row'})).toHaveLength(0);
        expect(tree.root.findAllByProps({testID: 'compact-row'}).length).toBeGreaterThan(0);
    });

    it('T-S14-5：压缩成功仍走原成功语义（「已压缩」+ session-transcript-changed 广播）', async () => {
        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(<SessionDetailScreen />);
            await flushPromises();
        });

        await act(async () => {
            tree.root.findByProps({testID: 'compact-row'}).props.onPress();
            await flushPromises();
        });
        expect(mockRunManualCompaction).toHaveBeenCalledTimes(1);

        // 压缩本体（挂起桩）以成功 Outcome 收场 → 成功尾巴跑完。
        await act(async () => {
            releaseRun!({kind: 'completed', value: {ok: true}});
            await flushPromises();
            await flushPromises();
            await flushPromises();
        });

        expect(mockShowToast).toHaveBeenCalledWith('已压缩', {kind: 'success'});
        expect(mockShowToast.mock.calls.some(([message]) => message === '已取消压缩')).toBe(false);
        const {DeviceEventEmitter} = require('react-native') as {DeviceEventEmitter: {emit: jest.Mock}};
        expect(DeviceEventEmitter.emit).toHaveBeenCalledWith('session-transcript-changed', {sessionId: 's1'});
        // 成功出口同样收起取消入口。
        expect(tree.root.findAllByProps({testID: 'compact-cancel-row'})).toHaveLength(0);
        expect(tree.root.findAllByProps({testID: 'compact-row'}).length).toBeGreaterThan(0);
    });
});
