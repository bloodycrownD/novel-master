/**
 * ChatStreamMetricsBarLive 双源数据测试（cr-func MF-2）：
 * - 重启水合的 interrupted 单元常驻（agentRunning=false、无 settled 投影）：
 *   快照优先——指标条显示恢复的冻结历时/字数（PRD「杀进程重进……指标恢复」）；
 * - starting 阶段被杀的 interrupted（计时与字数皆零）：无内容不显示空指标条；
 * - 无单元（宽限销毁后）：退 manager 级 settled 投影「上次生成」不断源；
 * - 活跃 run：快照 live 计时显示「生成中」（既有行为不回归）。
 * - metric-detail-sheet：指标条 onPress 打开用量 sheet（visible 翻真自取），
 *   弹窗状态独立于 250ms tick（metrics props 引用不随弹窗开关变化）。
 */
import React from 'react';
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Text} from 'react-native';
import {SimpleEventBus, TOKEN_ESTIMATE_START_RATES} from '@novel-master/core/common';
import {
    EVENT_AGENT_RUN_FINISHED,
    EVENT_AGENT_RUN_STARTED,
    EVENT_AGENT_STREAM_TEXT_DELTA,
    EVENT_AGENT_STREAM_USAGE,
} from '@novel-master/core/model/events';
import {CoreServices} from '@novel-master/core/registry';
import {SessionStreamUnitManager} from '@/lib/service/chat/impl/session-stream-unit-manager.service';
import {StreamTokenEstimator} from '@/lib/logic/chat/stream-token-estimator';
import {fakeServices} from '../test-utils/fake-services';

// 对象装配改道（原 lib/manager 模块级单例随换名转发退役）：manager 与本套件都经核心常驻行取进程级 Agent 运行标记（同一实例，跨 install 换代保留）。
const agentActivity = CoreServices.get('agentActivityService');

const mockRunAgentTurn = jest.fn(
    () => new Promise(() => undefined) as Promise<unknown>,
);

let mockManager: SessionStreamUnitManager | undefined;
/** MetricDetailSheet 经 Container.get('usageStats').service 自取（弹窗用例注入 stub）。 */
const mockGetSessionUsageDetail = jest.fn<(...args: unknown[]) => Promise<unknown>>();

// 片5：组件改经 MessagesService.streamUnits() 取 manager（useRuntime 已退役），
// 替身随之换到包内服务文件，manager 仍按用例经 mockManager 注入。
jest.mock('../src/lib/service/chat/impl/messages.service', () => ({
    MessagesService: {streamUnits: () => mockManager},
}));

// 组件树已切 registry 取件（Container.get('usageStats')）：测试按槽给替身（spec §10.1），读未填槽即抛。
jest.mock('../src/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
fakeServices('usageStats', {service: {getSessionUsageDetail: mockGetSessionUsageDetail}});
// 组件取 manager 改经登记表（Container.get('chatMessages').streamUnits()）：chatMessages 槽
// 延迟解引用用例经 mockManager 注入的 harness manager（旧 messages.service mock 随组件切换退役）。
fakeServices('chatMessages', {streamUnits: () => mockManager});

jest.mock('../src/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {bgSecondary: '#111', textSecondary: '#ccc'},
    }),
}))

jest.mock('../src/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {bgSecondary: '#111', textSecondary: '#ccc'},
    }),
}));

// AppModal 走 RN 原生 Modal，jest 环境渲染不出内容，换透传 View
// （metric-detail-sheet 的 sheet 用例需要，范式同 directory-rule-sheet.test）。
jest.mock('../src/ui/dialog/AppModal', () => {
    const mockReact = require('react');
    return {
        AppModal: ({
            children,
            visible,
        }: {
            children?: React.ReactNode;
            visible?: boolean;
        }) =>
            visible
                ? mockReact.createElement('View', {testID: 'app-modal'}, children)
                : null,
    };
});

// eslint-disable-next-line import/first
import {ChatStreamMetricsBarLive} from '../src/components/chat/ChatStreamMetricsBarLive';
// eslint-disable-next-line import/first
import {ChatStreamMetricsBar} from '../src/components/chat/ChatStreamMetricsBar';
import {UserInput} from '@novel-master/core/model/agent';

function buildHarness(): {
    manager: SessionStreamUnitManager;
    eventBus: SimpleEventBus;
} {
    const eventBus = new SimpleEventBus();
    // runRepository（R14 core run 生命周期通道）：本套件无持久层与在途 run 断言，
    // 给空转桩——受理门禁常开、run 态读写/水合/收尾 no-op。
    const runRepository = {
        canAcceptRun: () => true,
        isSessionRunActive: () => false,
        markRunStarted: () => undefined,
        recordRunState: () => undefined,
        writeThroughRunState: () => undefined,
        flushRunState: () => undefined,
        forgetRunState: () => undefined,
        acceptRun: () => undefined,
        settleRunState: () => undefined,
        cancelRun: () => false,
        hydrateRunStates: async () => ({interruptedRows: [], settledRows: []}),
        writeSessionFinalRate: () => undefined,
    };
    // 对象装配改道（原构造注入 deps；本文件 registry 被/mock，假件经 fake-services 槽登记，
    // manager 类内取值属性调用时经 fakeGet 现取）：abortRegistry 随结构退役（门禁走 runRepository）。
    fakeServices('eventBus', eventBus);
    // 错误通道迁移后 sessions/projects 读口走 Result：queryById / getById（旧 get 已收敛）。
    fakeServices('sessions', {queryById: async () => ({ok: true as const, value: {id: 's1', title: '会话'}})});
    fakeServices('projects', {getById: async () => ({ok: true as const, value: {id: 'p1', name: '项目'}})});
    // 消息读口已收敛 queryByParams 单口（返回 Result 空集；旧 listBySessionTail/Page 已退役）。
    fakeServices('messages', {
        queryByParams: jest.fn(async () => ({ok: true as const, value: [] as unknown[]})),
    });
    fakeServices('notifications', {registerTapHandling: jest.fn(() => jest.fn()), navigateToChatTab: jest.fn(), startKeepAliveService: jest.fn(async () => undefined), stopKeepAliveService: jest.fn(async () => undefined), notifyRunFinished: jest.fn(async () => undefined)});
    fakeServices('agentTurn', {run: mockRunAgentTurn});
    fakeServices('runRepository', runRepository);
    fakeServices('streamUnitTuning', {yieldQuantum: async () => undefined});
    fakeServices('tokenEstimatorFactory', {createForSession: () => StreamTokenEstimator.create(TOKEN_ESTIMATE_START_RATES)});
    const manager = new SessionStreamUnitManager();
    manager.markHydrated();
    return {manager, eventBus};
}

/** 挂载指标条并读取其全部文案（含 Step 7 中断徽标；无 Text 节点返回 null）。 */
function renderMetricsLine(
    agentRunning: boolean,
    sessionId: string,
): string | null {
    let tree: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(
            <ChatStreamMetricsBarLive
                agentRunning={agentRunning}
                sessionId={sessionId}
            />,
        );
    });
    const textNodes = tree!.root.findAllByType(Text);
    const line =
        textNodes.length > 0
            ? textNodes.map(node => String(node.props.children)).join(' | ')
            : null;
    act(() => {
        tree!.unmount();
    });
    return line;
}

describe('ChatStreamMetricsBarLive 双源（快照优先 / settled 投影兜底）', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        agentActivity.decrement();
        mockRunAgentTurn.mockClear();
    });

    afterEach(() => {
        mockManager?.dispose();
        mockManager = undefined;
        mockGetSessionUsageDetail.mockClear();
        jest.useRealTimers();
        agentActivity.decrement();
    });

    it('水合 interrupted 单元：显示恢复的冻结历时与字数（无 settled 投影可退）', () => {
        const h = buildHarness();
        mockManager = h.manager;
        // 重启水合现场：run 被杀时持久层只有 running 行——水合建 interrupted
        // 单元（agentRunning=false），settled 投影不存在。
        const unit = mockManager.adoptInterruptedUnit('s1', 'p1');
        unit.hydrateFromRunState({
            runId: 'run-old',
            startedAtMs: 2_000,
            settledAtMs: 5_000,
            metrics: {
                textChars: 123,
                thinkingChars: 45,
                completionTokens: 88,
                tokenSource: 'usage',
            },
            partialText: '中断正文',
            partialThinking: '',
            pendingChildren: [],
        });
        expect(mockManager.getSettledProjection('s1')).toBe(null);

        const line = renderMetricsLine(false, 's1');
        // Step 7 中断正面标识：interrupted 冻结指标前带「已中断」徽标。
        expect(line).toContain('已中断');
        expect(line).toContain('上次生成');
        expect(line).toContain('3.0s'); // 冻结历时 = 5000 - 2000
        // T-M6/T-M8：中断现场恢复 token 数与 source（水合后 token 不归零）。
        expect(line).toContain('输出 88 tok');
    });

    it('starting 阶段被杀的 interrupted（计时与字数皆零）：不显示空指标条', () => {
        const h = buildHarness();
        mockManager = h.manager;
        const unit = mockManager.adoptInterruptedUnit('s1', 'p1');
        unit.hydrateFromRunState({
            runId: '',
            startedAtMs: 0,
            settledAtMs: 5_000,
            metrics: {
                textChars: 0,
                thinkingChars: 0,
                completionTokens: 0,
                tokenSource: 'heuristic',
            },
            partialText: '',
            partialThinking: '',
            pendingChildren: [],
        });

        expect(renderMetricsLine(false, 's1')).toBe(null);
    });

    it('无单元（宽限销毁后）：退 settled 投影显示「上次生成」', () => {
        const h = buildHarness();
        mockManager = h.manager;
        mockManager.startRun('s1', 'p1', new UserInput('hi'));
        h.eventBus.publish(EVENT_AGENT_RUN_STARTED, {
            sessionId: 's1',
            projectId: 'p1',
            runId: 'r1',
        });
        h.eventBus.publish(EVENT_AGENT_STREAM_TEXT_DELTA, {
            sessionId: 's1',
            runId: 'r1',
            text: 'abcde',
        });
        act(() => {
            jest.advanceTimersByTime(96 + 1_000);
        });
        h.eventBus.publish(EVENT_AGENT_RUN_FINISHED, {
            sessionId: 's1',
            projectId: 'p1',
            runId: 'r1',
            stopReason: 'end_turn',
        } as never);
        // 宽限到期：单元销毁出表，settled 投影常驻兜底。
        act(() => {
            jest.advanceTimersByTime(30_000);
        });
        expect(mockManager.snapshot('s1')).toBe(null);
        expect(mockManager.getSettledProjection('s1')).not.toBe(null);

        const line = renderMetricsLine(false, 's1');
        expect(line).toContain('上次生成');
        // 无模型权重 → 单元用起点权重估 abcde = 1.136 → 展示取整 1。
        expect(line).toContain('输出 1 tok');
        expect(line).not.toContain('0.0s'); // 历时 ≥ 1096ms，非零起点
    });

    it('冻结态显示末值速率段（「上次生成 … · N tok/s」）', () => {
        const h = buildHarness();
        mockManager = h.manager;
        mockManager.startRun('s1', 'p1', new UserInput('hi'));
        h.eventBus.publish(EVENT_AGENT_RUN_STARTED, {
            sessionId: 's1',
            projectId: 'p1',
            runId: 'r1',
        });
        for (let i = 0; i < 6; i += 1) {
            h.eventBus.publish(EVENT_AGENT_STREAM_TEXT_DELTA, {
                sessionId: 's1',
                runId: 'r1',
                text: 'x'.repeat(50),
            });
            act(() => {
                jest.advanceTimersByTime(250);
            });
        }
        h.eventBus.publish(EVENT_AGENT_RUN_FINISHED, {
            sessionId: 's1',
            projectId: 'p1',
            runId: 'r1',
            stopReason: 'end_turn',
        } as never);

        const line = renderMetricsLine(false, 's1');
        expect(line).toContain('上次生成');
        expect(line).toContain('输出 68 tok'); // 起点权重 300 个 latin × 0.2272 = 68.16
        // 末值速率段（此前冻结态整段省略）：有样本即显示，且不是衰减后的零头。
        expect(line).toMatch(/\d+(\.\d)? tok\/s/);
        expect(line).not.toMatch(/(^| )0 tok\/s/);
    });

    it('活跃 run：快照 live 计时显示「生成中」（agentRunning=true）', () => {
        const h = buildHarness();
        mockManager = h.manager;
        mockManager.startRun('s1', 'p1', new UserInput('hi'));
        h.eventBus.publish(EVENT_AGENT_RUN_STARTED, {
            sessionId: 's1',
            projectId: 'p1',
            runId: 'r1',
        });
        h.eventBus.publish(EVENT_AGENT_STREAM_TEXT_DELTA, {
            sessionId: 's1',
            runId: 'r1',
            text: 'abcde',
        });
        act(() => {
            jest.advanceTimersByTime(96);
        });

        const line = renderMetricsLine(true, 's1');
        expect(line).toContain('生成中');
        // 起点权重 abcde = 1.136 → 展示取整 1（首秒样本不足省略速率段）。
        expect(line).toContain('输出 1 tok');
    });

    it('无单元且无 settled 投影：不渲染指标条', () => {
        const h = buildHarness();
        mockManager = h.manager;
        expect(renderMetricsLine(false, 's1')).toBe(null);
    });

    it('T-M10: heuristic→usage 覆盖瞬间滑窗重 seed，速率无尖刺', () => {
        const h = buildHarness();
        mockManager = h.manager;
        mockManager.startRun('s1', 'p1', new UserInput('hi'));
        h.eventBus.publish(EVENT_AGENT_RUN_STARTED, {
            sessionId: 's1',
            projectId: 'p1',
            runId: 'r1',
        });

        let tree!: TestRenderer.ReactTestRenderer;
        const readLine = (): string | null => {
            const textNodes = tree.root.findAllByType(Text);
            return textNodes.length > 0
                ? textNodes.map(node => String(node.props.children)).join(' | ')
                : null;
        };

        act(() => {
            tree = TestRenderer.create(
                <ChatStreamMetricsBarLive agentRunning={true} sessionId="s1" />,
            );
        });

        // heuristic 阶段：慢速积累（每秒 ~3 字符 ≈ 1 tok）。
        for (let i = 0; i < 6; i += 1) {
            h.eventBus.publish(EVENT_AGENT_STREAM_TEXT_DELTA, {
                sessionId: 's1',
                runId: 'r1',
                text: 'abc',
            });
            act(() => {
                jest.advanceTimersByTime(1_000);
            });
        }
        const beforeCorrection = readLine();
        expect(beforeCorrection).toContain('生成中');
        expect(beforeCorrection).toContain('输出 4 tok'); // 起点权重 18 个 latin × 0.2272 = 4.0896

        // usage 校正：真值跳变到 1200（中文低估约半的典型幅度）。
        h.eventBus.publish(EVENT_AGENT_STREAM_USAGE, {
            sessionId: 's1',
            runId: 'r1',
            completionTokens: 1_200,
            source: 'usage',
        });
        act(() => {
            jest.advanceTimersByTime(500);
        });
        const atCorrection = readLine();
        expect(atCorrection).toContain('输出 1,200 tok');
        // 重 seed 后窗口仅 1 个样本：速率段省略（绝无 4800 tok/s 之类的尖刺数字）。
        expect(atCorrection).not.toMatch(/\d+ tok\/s/);

        // 校正后从真值起算：继续 usage 递增，速率回到平滑小值。
        h.eventBus.publish(EVENT_AGENT_STREAM_USAGE, {
            sessionId: 's1',
            runId: 'r1',
            completionTokens: 1_206,
            source: 'usage',
        });
        act(() => {
            jest.advanceTimersByTime(1_000);
        });
        const afterRecovery = readLine();
        expect(afterRecovery).toMatch(/输出 1,206 t/);
        expect(afterRecovery).not.toMatch(/\d{3,} tok\/s/); // 无三位数以上尖刺

        act(() => {
            tree.unmount();
        });
    });

    it('metric-detail-sheet：onPress 打开用量 sheet（按 sessionId 自取）；弹窗开关不改指标条 metrics props 引用', async () => {
        const h = buildHarness();
        mockManager = h.manager;
        // 冻结指标现场（settled 投影兜底也行，这里用快照优先路径）。
        const unit = mockManager.adoptInterruptedUnit('s1', 'p1');
        unit.hydrateFromRunState({
            runId: 'run-old',
            startedAtMs: 2_000,
            settledAtMs: 5_000,
            metrics: {
                textChars: 10,
                thinkingChars: 0,
                completionTokens: 8,
                tokenSource: 'usage',
            },
            partialText: 'x',
            partialThinking: '',
            pendingChildren: [],
        });
        // 错误通道迁移二期后走 Result（sheet 侧 `!ok` 即 throw）。详情 DTO 已无
        // totals（T-MS4），占用行读数走 contextUsage。
        mockGetSessionUsageDetail.mockResolvedValue({
            ok: true,
            value: {
                last: {
                    seq: 3,
                    modelName: 'claude-x',
                    provider: 'anthropic',
                    promptTokens: 100,
                    completionTokens: 40,
                    cacheReadTokens: 2048,
                    cacheCreationTokens: null,
                    atMs: 1,
                },
                visibleMessageCount: 5,
                toolUseCount: 2,
                contextUsage: {tokenCount: 24_000, contextWindow: 128_000, source: 'provider'},
            },
        });

        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(
                <ChatStreamMetricsBarLive agentRunning={false} sessionId="s1" />,
            );
        });
        const barBefore = tree.root.findByType(ChatStreamMetricsBar);
        const metricsBefore = barBefore.props.metrics;
        // 打开前 sheet 不可见（AppModal mock visible=false 渲 null，无取数）。
        expect(mockGetSessionUsageDetail).not.toHaveBeenCalled();

        await act(async () => {
            barBefore.props.onPress();
        });
        // sheet 打开：按 Live 层的 sessionId 自取并渲染两段内容。
        expect(mockGetSessionUsageDetail).toHaveBeenCalledWith('s1');
        const texts = tree.root
            .findAllByType(Text)
            .map(node => String(node.props.children));
        expect(texts.join()).toContain('用量详情');
        expect(texts.join()).toContain('claude-x');
        // 指标条 metrics props 值未变（弹窗状态独立 state，不进 metrics 快照；
        // 引用每帧重建是 Live 既有行为——250ms tick 亦然，隔离语义取值相等）。
        const barAfter = tree.root.findByType(ChatStreamMetricsBar);
        expect(barAfter.props.metrics).toStrictEqual(metricsBefore);
        expect(barAfter.props.interrupted).toBe(true);

        act(() => {
            tree.unmount();
        });
    });
});
