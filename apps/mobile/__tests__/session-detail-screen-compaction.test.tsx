/**
 * T-S14：会话详情页手动压缩的真实取消入口（signal-abort-scope Step 14）。
 *
 * 详情页压缩入口此前只有「确认开始压缩」，压缩跑起来后没有取消入口；八期在
 * runManualCompaction 接了 scope / ABORT_KEY.compaction 后，本套件钉住：
 * - 压缩在途时压缩卡片就地换成「取消压缩」入口，点击经 abortRegistry 派发到
 *   已注册的 scope；
 * - AbortError 被调用方收掉（不产生 unhandled rejection），只留「已取消压缩」
 *   提示、不弹错误 toast，在途状态复位（卡片回到常态）；
 * - 成功语义不变（「已压缩」+ session-transcript-changed 广播）。
 *
 * unhandled rejection 的检测口径：本仓 Jest 环境下 vm 内 promise 不触发
 * process 级 `unhandledRejection` 监听（已用探针验证），但 Jest 自己会把
 * 未处理的 rejection 直接判该用例失败。因此断言方式为「取消出口的 catch
 * 分支确实执行」（只有 rejection 被同步接住才会走到「已取消压缩」提示），
 * 变异验证：把调用侧的 .catch 去掉后本条用例立即变红。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';

import {ABORT_KEY} from '@novel-master/core/model/abort';
import {AbortRegistryFactory} from '@novel-master/core/factory';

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
const mockLoadChatAgentMeta = jest.fn();
const mockShowToast = jest.fn();
const mockGetHideStartDepth = jest.fn();
const mockRunCompaction = jest.fn();

// 压缩本体导出面重组：core 的 Compaction.run 改名 DefaultCompactionRunService.runCompaction
// （api/service/compaction-conditions），替身随新形态，spy 面不变。
jest.mock('@novel-master/core/service/compaction-conditions', () => ({
    DefaultCompactionRunService: {runCompaction: (...args: unknown[]) => mockRunCompaction(...args)},
}));

const mockRuntime = {
    // 真实注册表：断言取消确实派发到 runManualCompaction 注册的 scope。
    abortRegistry: AbortRegistryFactory.create(),
    compactionConditionEvaluator: {getHideStartDepth: (...args: unknown[]) => mockGetHideStartDepth(...args)},
    sessionKkv: {get: jest.fn(), set: jest.fn(), delete: jest.fn()},
    messages: {listBySession: jest.fn()},
    messageTranscriptEffects: {},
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

// 树内组件已切 registry 取件（spec §10.4）：Services.get 接 fake-services 槽。
jest.mock('@/lib/service/registry', () => ({
    Services: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

import {fakeServices} from '../test-utils/fake-services';
import {createMessagesService} from '@/lib/service/chat/impl/messages.service';
import {ManualCompactionService} from '@/lib/service/chat/impl/manual-compaction.service';

// agentActivity 槽同语义返回 false（旧 services holder mock 的 isActive 替身）。
fakeServices('agentActivity', {isActive: () => false, subscribe: () => () => undefined});
// sessionStreamUnitManager 槽：详情页压缩入口按「本会话是否有进行中的 run」拦截（hasActiveRun）。
const mockHasActiveRun = jest.fn((_sessionId: string) => false);
fakeServices('sessionStreamUnitManager', {hasActiveRun: mockHasActiveRun});
// chatSessionsApi 槽：load() 首屏读 get / loadAgentMeta（同一组 jest.fn）。
fakeServices('chatSessionsApi', {get: mockSessionsGet, rename: mockSessionsRename, loadAgentMeta: mockLoadChatAgentMeta});
// chatMessages 槽：真 createMessagesService + 真 createManualCompaction 编排
// （字面量假 deps，abortRegistry 是真实注册表）——压缩注册/取消链的断言面不变。
fakeServices('chatMessages', createMessagesService({
    messages: mockRuntime.messages,
    abortRegistry: mockRuntime.abortRegistry,
    manualCompaction: new ManualCompactionService({compactionRepo: {runManualCompaction: async () => ({kind: 'completed', value: {ok: true}}), cancelManualCompaction: () => undefined}} as never),
    coreMcp: {connectionManager: {connectUnconnected: async () => undefined}},
    sessionStreamUnitManager: {},
} as never));

// 树内已切 registry 取件（Services.get('projectComposerStatus')）：按槽供静默桩（spec §10.4）。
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
const mockAppConfirm = jest.fn();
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
        mockGetHideStartDepth.mockResolvedValue({ok: true, value: 3});
        mockRunCompaction.mockResolvedValue({ok: true});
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

    it('T-S14-4：压缩在途卡片就地换成取消入口，取消经 registry 派发、无 unhandled rejection 且状态复位', async () => {
        const depth = deferred<{ok: true; value: number}>();
        mockGetHideStartDepth.mockReturnValue(depth.promise);
        const abortSpy = jest.spyOn(mockRuntime.abortRegistry, 'abort');
        // scope 实例经 register spy 捕获：registry 无公开 get 读口（测试不算消费者，
        // 不为断言在生产类上加假公开），捕获参数与 get(key) 观察到的是同一实例。
        const registerSpy = jest.spyOn(mockRuntime.abortRegistry, 'register');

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

        // 在途：常态卡片收起，同一位置换成取消入口。
        // （RN mock 里 Pressable 与它渲染出的宿主 View 都带 testID，命中数 > 0 即可。）
        expect(tree.root.findAllByProps({testID: 'compact-row'})).toHaveLength(0);
        const cancelRows = tree.root.findAllByProps({testID: 'compact-cancel-row'});
        expect(cancelRows.length).toBeGreaterThan(0);
        const cancelRow = cancelRows[0]!;
        const jsonInFlight = JSON.stringify(tree.toJSON());
        expect(jsonInFlight).toContain('正在压缩…');
        expect(jsonInFlight).toContain('取消');
        const scope = registerSpy.mock.calls.find(([key]) => key === ABORT_KEY.compaction('s1'))?.[1];
        expect(scope).toBeDefined();
        expect(mockRunCompaction).not.toHaveBeenCalled();

        // 点取消入口 → 经注册表派发到 runManualCompaction 注册的 scope。
        await act(async () => {
            cancelRow.props.onPress();
            await flushPromises();
        });
        expect(abortSpy).toHaveBeenCalledWith(ABORT_KEY.compaction('s1'));

        // 深度读回 → beforeHide 检查点命中取消 → 边界 throw AbortError.create()。
        await act(async () => {
            depth.resolve({ok: true, value: 3});
            await flushPromises();
            await flushPromises();
            await flushPromises();
        });

        expect(mockRunCompaction).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith('已取消压缩');
        // 取消不是失败：不弹错误 toast。
        expect(mockShowToast.mock.calls.some(([message]) => String(message).includes('压缩失败'))).toBe(false);
        // 「已取消压缩」只可能由 .catch 的 AbortError 分支吐出——这条断言即证明
        // 取消 rejection 被同步接住（漏 catch 时 Jest 会直接判本用例失败）。
        await flushPromises();
        // 状态复位：取消入口收起，压缩卡片回到常态；scope 已反注册。
        expect(tree.root.findAllByProps({testID: 'compact-cancel-row'})).toHaveLength(0);
        expect(tree.root.findAllByProps({testID: 'compact-row'}).length).toBeGreaterThan(0);
        expect(mockRuntime.abortRegistry.has(ABORT_KEY.compaction('s1'))).toBe(false);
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
            await flushPromises();
            await flushPromises();
        });

        expect(mockRunCompaction).toHaveBeenCalledTimes(1);
        expect(mockShowToast).toHaveBeenCalledWith('已压缩', {kind: 'success'});
        expect(mockShowToast.mock.calls.some(([message]) => message === '已取消压缩')).toBe(false);
        const {DeviceEventEmitter} = require('react-native') as {DeviceEventEmitter: {emit: jest.Mock}};
        expect(DeviceEventEmitter.emit).toHaveBeenCalledWith('session-transcript-changed', {sessionId: 's1'});
        // 成功出口同样收起取消入口。
        expect(tree.root.findAllByProps({testID: 'compact-cancel-row'})).toHaveLength(0);
        expect(tree.root.findAllByProps({testID: 'compact-row'}).length).toBeGreaterThan(0);
    });
});
