/**
 * T-S14：手动压缩的真实取消入口（signal-abort-scope Step 14）。
 *
 * 聊天页压缩入口此前只有「确认开始压缩」，压缩跑起来后没有取消入口；
 * 八期在 runManualCompaction 接了 scope / ABORT_KEY.compaction 后，本套件钉住：
 * - 压缩在途经 action toast 挂出「取消压缩」，点击经 abortRegistry 派发到
 *   runManualCompaction 注册的 scope；
 * - AbortError 被调用方收掉（不产生 unhandled rejection），只留「已取消压缩」
 *   提示、不弹错误 toast，在途标记复位；
 * - 在途再点「压缩上下文」不重复发起（重复 register 会覆盖旧 scope）；
 * - 成功语义不变（「已压缩」）。不可中断窗口内的取消由 core 侧 checkpoint
 *   位置保证（见 manual-compaction.test.ts 的 T-S16）。
 *
 * unhandled rejection 的检测口径：本仓 Jest 环境下 vm 内 promise 不触发
 * process 级 `unhandledRejection` 监听（已用探针验证），但 Jest 自己会把
 * 未处理的 rejection 直接判该用例失败。因此断言方式为「取消出口的 catch
 * 分支确实执行」（只有 rejection 被同步接住才会走到「已取消压缩」提示），
 * 变异验证：把调用侧的 .catch 去掉后本套件两条取消用例立即变红
 * （Jest 报 `AbortError: Request aborted`）。
 */
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

import {fakeServices} from '../test-utils/fake-services';
import {ABORT_KEY} from '@novel-master/core/model/abort';
import {Result, type AppError} from '@novel-master/core/common';
import type {CoreSet} from '@novel-master/core/registry';
import {ManualCompactionManager, type AbortRegistry} from '../test-utils/core-shim';
import {bindCoreContainer} from '../../../packages/core/dist/api/registry/core-container.js';
import {ManualCompactionManager as MobileManualCompactionManager} from '@/lib/manager/manual-compaction.manager';
import {useChatTabMessageActions} from '@/lib/hooks/chat/useChatTabMessageActions';

// 核心取件假登记（di 方案 bindCoreContainer 持有者形态）：核心编排的 conditions 依赖
// （CoreContainer.get("compactionConditionsService")）经假表按需覆盖。
const coreEntries = new Map<string, unknown>();
bindCoreContainer({
    get: <K extends keyof CoreSet>(name: K): CoreSet[K] => {
        const value = coreEntries.get(name);
        if (value === undefined) throw new Error(`测试假登记缺条目：${String(name)}`);
        return value as CoreSet[K];
    },
    openScoped: () => undefined,
});
import {MessagesService as MessagesServiceImpl} from '@/lib/service/chat/impl/messages.service';
import type {MessagesService} from '@/lib/service/chat/port/messages.port';

const mockRunCompaction = jest.fn<(...args: unknown[]) => Promise<{ok: boolean}>>();
const mockGetHideStartDepth = jest.fn<(...args: unknown[]) => Promise<{ok: boolean; value?: number}>>();
const mockReloadMessages = jest.fn<(force?: boolean) => Promise<unknown>>();
const mockRefreshChatTokenLabel = jest.fn<() => Promise<void>>();
const mockShowToast = jest.fn();

// 压缩本体单点在核心 run-compaction.manager 的 CompactionOps：mock 该深文件的类，
// run 转接 spy 面不变（对象装配后编排不再方法内 new，改从登记行 compactionOps 取，
// 见 makeChatMessages 里的假表登记）。
jest.mock('../../../packages/core/dist/internal/domain/manager/compaction-conditions/run-compaction.manager.js', () => {
    const actual = jest.requireActual<Record<string, unknown>>('../../../packages/core/dist/internal/domain/manager/compaction-conditions/run-compaction.manager.js');
    return {
        ...actual,
        CompactionOps: class {
            run(...runArgs: unknown[]) {
                return mockRunCompaction(...runArgs);
            }
        },
    };
});

// mock 生效后沿同一路径再取一次 CompactionOps：类已换成 run → mockRunCompaction 的替身。
const MockedCompactionOps = (require('../../../packages/core/dist/internal/domain/manager/compaction-conditions/run-compaction.manager.js') as {CompactionOps: new () => {run: (...args: unknown[]) => Promise<unknown>}}).CompactionOps;

jest.mock('@react-native-clipboard/clipboard', () => ({
    __esModule: true,
    default: {setString: jest.fn()},
}));

// useChatTabMessageActions 已切 registry 取件（Container.get('chatMessages') 取压缩/分叉/回滚出口，
// Container.get('projectComposerStatus') 取刷新尾巴）：测试按槽供替身（spec §10.1）。
const mockRefreshAfterFloorOrCompaction = jest.fn(async () => undefined);
const mockRefreshAfterSessionKkvCleared = jest.fn(async () => undefined);
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
fakeServices('projectComposerStatus', {refreshAfterFloorOrCompaction: mockRefreshAfterFloorOrCompaction, refreshAfterSessionKkvCleared: mockRefreshAfterSessionKkvCleared});

// 确认弹窗桥替身：自动按「压缩」（确认位）收场——被测的是压缩在途的取消入口，不是确认框本身。
const mockAppConfirm = jest.fn<(...args: unknown[]) => Promise<'confirm' | 'middle' | 'cancel' | null>>();
jest.mock('@/lib/app-confirm', () => ({
    AppConfirm: {confirm: (...args: unknown[]) => mockAppConfirm(...args)},
}));

type ToastOptions = {actionLabel?: string; onAction?: () => void};
type ToastCall = [string, ToastOptions | undefined];

function toastCalls(): ToastCall[] {
    return mockShowToast.mock.calls as unknown as ToastCall[];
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

/** chatMessages 替身（spec §10.1 槽填充）：压缩编排走真链——对象装配后核心
 * ManualCompactionManager 无构造参数（registry 是类自有进程级登记表，取消派发落在
 * 真实实例上，测试断言面 spy 同一实例的 registry），深度读数经假登记 compactionConditions
 * 条目接 mockGetHideStartDepth；端上 Outcome 映射壳手机端 ManualCompactionManager +
 * MessagesService 均无参构造，五槽按取值属性清单登记。压缩本体（run-compaction.manager
 * 的 CompactionOps.run）已被本文件 mock。 */
function makeChatMessages(): {abortRegistry: AbortRegistry; chatMessages: MessagesService} {
    const coreManual = new ManualCompactionManager();
    coreEntries.clear();
    coreEntries.set('compactionConditionsService', {getHideStartDepth: (...args: unknown[]) => mockGetHideStartDepth(...args)});
    // 编排取压缩本体走 CoreContainer.get("compactionOps")（构造参数整改：CompactionOps
    // 登记成行，manual-compaction.manager 类内取行）：假表登记 mock 过的类实例，
    // run 仍转接 mockRunCompaction。
    coreEntries.set('compactionOps', new MockedCompactionOps());
    fakeServices('messages', {listBySession: jest.fn()});
    fakeServices('compactionRepository', {
        runManualCompaction: (scope: {projectId: string; sessionId: string}) => coreManual.runManualCompaction(scope),
        cancelManualCompaction: (sessionId: string) => coreManual.cancelManualCompaction(sessionId),
    });
    fakeServices('manualCompactionManager', new MobileManualCompactionManager());
    fakeServices('mcpConfigRepository', {});
    fakeServices('sessionStreamUnitManager', {});
    const chatMessages = new MessagesServiceImpl();
    return {abortRegistry: coreManual.registry, chatMessages};
}

function mountActions(chatMessages: MessagesService) {
    // hook 已切 registry 取件：chatMessages 槽逐用例填真工厂替身（spec §10.1）。
    fakeServices('chatMessages', chatMessages);
    let api!: ReturnType<typeof useChatTabMessageActions>;
    function Harness() {
        api = useChatTabMessageActions({
            projectId: 'p1',
            sessionId: 's1',
            chatMessages: [],
            reloadMessages: mockReloadMessages,
            setDraftRestoreToken: jest.fn(),
            agentRunning: false,
            resetStreamingDisplay: jest.fn(),
            showToast: mockShowToast,
            refreshChatTokenLabel: mockRefreshChatTokenLabel,
            bumpWorktreeUiToken: jest.fn(),
            reloadLists: jest.fn<() => Promise<Result<void, AppError>>>(),
            setCurrentSession: jest.fn<(sessionId: string) => Promise<void>>(),
            setChatSubview: jest.fn(),
            setConversationPanel: jest.fn(),
            setMessageEditPrompt: jest.fn(),
        });
        return null;
    }
    act(() => {
        TestRenderer.create(React.createElement(Harness));
    });
    return api;
}

describe('useChatTabMessageActions 手动压缩取消入口（T-S14）', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockAppConfirm.mockResolvedValue('confirm');
        mockGetHideStartDepth.mockResolvedValue({ok: true, value: 3});
        mockRunCompaction.mockResolvedValue({ok: true});
        mockReloadMessages.mockResolvedValue(undefined);
        mockRefreshChatTokenLabel.mockResolvedValue(undefined);
    });

    it('T-S14-1：在途 action toast 挂出取消入口，点击派发 ABORT_KEY.compaction；取消出口无 unhandled rejection 且状态复位', async () => {
        const {abortRegistry, chatMessages} = makeChatMessages();
        const depth = deferred<{ok: true; value: number}>();
        mockGetHideStartDepth.mockReturnValue(depth.promise);
        const abortSpy = jest.spyOn(abortRegistry, 'abort');
        // scope 实例经 register spy 捕获：registry 无公开 get 读口（测试不算消费者，
        // 不为断言在生产类上加假公开），捕获参数与 get(key) 观察到的是同一实例。
        const registerSpy = jest.spyOn(abortRegistry, 'register');
        const api = mountActions(chatMessages);

        await act(async () => {
            api.handleCompactSession();
            // 确认弹窗按 promise 收场：等回填后的微任务把「开始压缩」跑起来。
            await Promise.resolve();
            await Promise.resolve();
        });

        // 确认框已自动确认：取消入口经 action toast 挂出（本屏反馈面就是 toast）。
        const cancelEntry = toastCalls().find(([, options]) => options?.actionLabel === '取消压缩');
        expect(cancelEntry).toBeDefined();
        const scope = registerSpy.mock.calls.find(([key]) => key === ABORT_KEY.compaction('s1'))?.[1];
        expect(scope).toBeDefined();
        // 入口检查点已过，正卡在「深度读回、hide 开始前」的可中断窗口。
        expect(mockRunCompaction).not.toHaveBeenCalled();

        // 点「取消压缩」→ 经注册表派发到 runManualCompaction 注册的 scope。
        act(() => cancelEntry![1]!.onAction!());
        expect(abortSpy).toHaveBeenCalledWith(ABORT_KEY.compaction('s1'));

        // 深度读回 → beforeHide 检查点命中取消 → 边界 throw AbortError.create()。
        await act(async () => {
            depth.resolve({ok: true, value: 3});
            await flushPromises();
            await flushPromises();
        });

        expect(mockRunCompaction).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith('已取消压缩');
        // 取消不是失败：不弹「压缩失败」错误 toast。
        expect(toastCalls().some(([message]) => String(message).includes('压缩失败'))).toBe(false);
        // finally 反注册：key 不残留（否则后续同会话压缩会被旧 scope 污染）。
        expect(abortRegistry.has(ABORT_KEY.compaction('s1'))).toBe(false);
        // 「已取消压缩」只可能由 .catch 的 AbortError 分支吐出——这条断言即证明
        // 取消 rejection 被同步接住（漏 catch 时 Jest 会直接判本用例失败）。
        await flushPromises();

        // 在途标记复位：再点「压缩上下文」弹的是新的确认框，不是重挂取消入口。
        expect(mockAppConfirm).toHaveBeenCalledTimes(1);
        await act(async () => {
            api.handleCompactSession();
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(mockAppConfirm).toHaveBeenCalledTimes(2);

        // 收尾：这一次也走取消，避免悬挂的 promise 跨用例。
        act(() =>
            toastCalls()
                .filter(([, options]) => options?.actionLabel === '取消压缩')
                .at(-1)![1]!.onAction!(),
        );
        await act(async () => {
            await flushPromises();
            await flushPromises();
        });
    });

    it('T-S14-2：在途再点「压缩上下文」不重复发起，只把取消入口重新挂出来', async () => {
        const {chatMessages} = makeChatMessages();
        const depth = deferred<{ok: true; value: number}>();
        mockGetHideStartDepth.mockReturnValue(depth.promise);
        const api = mountActions(chatMessages);

        await act(async () => {
            api.handleCompactSession();
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(mockAppConfirm).toHaveBeenCalledTimes(1);

        await act(async () => {
            api.handleCompactSession();
            await Promise.resolve();
            await Promise.resolve();
        });

        // 不弹第二次确认框、不重读深度、不重复 register（重复 register 会覆盖
        // 旧 scope，旧 scope 的取消即失效）。
        expect(mockAppConfirm).toHaveBeenCalledTimes(1);
        expect(mockGetHideStartDepth).toHaveBeenCalledTimes(1);
        expect(toastCalls().filter(([, options]) => options?.actionLabel === '取消压缩')).toHaveLength(2);

        // 收尾：取消并放开深度读，让 promise 正常 settle。
        act(() => toastCalls().filter(([, options]) => options?.actionLabel === '取消压缩')[1]![1]!.onAction!());
        await act(async () => {
            depth.resolve({ok: true, value: 3});
            await flushPromises();
            await flushPromises();
        });
    });

    it('T-S14-3：压缩成功仍走原成功语义（「已压缩」，无取消误报）', async () => {
        const {chatMessages} = makeChatMessages();
        const api = mountActions(chatMessages);

        await act(async () => {
            api.handleCompactSession();
            await flushPromises();
            await flushPromises();
        });

        expect(mockRunCompaction).toHaveBeenCalledTimes(1);
        expect(mockReloadMessages).toHaveBeenCalledWith(true);
        expect(mockShowToast).toHaveBeenCalledWith('已压缩', {kind: 'success'});
        expect(toastCalls().some(([message]) => message === '已取消压缩')).toBe(false);
    });
});
