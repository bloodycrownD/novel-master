/**
 * 子会话屏（SubagentSessionScreen）指标条渲染护栏（cr-fix-spec
 * mobile-metrics/G-2）：7a63a779 新增的子会话指标条此前零测试。
 *
 * 三态覆盖：
 * - 活跃：消费型单元的 running 快照 → 「生成中」；
 * - 终态：FINISHED 收尾后的冻结快照 → 「上次生成 · 历时 · 输出 N tok · N tok/s」；
 * - 中断：水合 interrupted 单元 → 「已中断」在屏上**只出现一次**
 *   （cr-fix-spec mobile-metrics/C-4：指标条能显示时不再叠屏级横幅；
 *   指标条不可见时由横幅兜底，仍是单标识）。
 *
 * 屏幕的 webview 在此套件只作哑元（本用例只锁指标条屏级装配，
 * 不重复 webview 引擎的既有覆盖）。
 *
 * @module test/subagent-session-screen-metrics
 */
import React from 'react';
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Text} from 'react-native';
import {Result} from '@novel-master/core/common';
import {SimpleEventBus, TOKEN_ESTIMATE_START_RATES} from '@novel-master/core/common';
import {
    EVENT_AGENT_RUN_FINISHED,
    EVENT_AGENT_RUN_STARTED,
    EVENT_AGENT_STREAM_TEXT_DELTA,
    EVENT_SUBAGENT_CHILD_SESSION_CREATED,
} from '@novel-master/core/model/events';
import {CoreServices} from '@novel-master/core/registry';
import {SessionStreamUnitManager} from '@/lib/service/chat/impl/session-stream-unit-manager.service';
import {StreamTokenEstimator} from '@/lib/logic/chat/stream-token-estimator';
import type { ChatMessageData } from '@novel-master/core/model/message';
import type {SessionStreamMessageProjection, SessionStreamUnitView} from '../src/lib/service/chat/port/session-stream-unit-manager.port';

const CHILD_SESSION_ID = 'child-1';

let mockManager: SessionStreamUnitManager | undefined;
/** metric-detail-sheet 用例的 usageStats 自取 stub（子会话统计断言）。 */
const mockGetSessionUsageDetail = jest.fn<(...args: unknown[]) => Promise<unknown>>();
/** ChatConversationWebView 哑组件收到的 props 流水（变体装配断言面）。 */
const mockChatWebViewProps: Array<Record<string, unknown>> = [];
/** 子会话屏的 navigation.navigate 断言面（handler 行为验证）。 */
const mockNavigate = jest.fn();
/**
 * 稳定的 navigation 对象（名字带 mock 前缀：jest.mock 工厂只允许引用
 * mock* 开头的模块级绑定）。真机 useNavigation 返回同一实例，若这里每次
 * 新建对象，handler 的 useCallback 会因 deps 变化而每次重渲染都换引用——
 * 「稳定引用」用例就成了对 mock 的自证而不是对实现的断言。
 */
const mockNavigation = {navigate: mockNavigate, setOptions: jest.fn()};

// isSettled 已搬 lib/logic/chat/stream-unit-status（spec §5.2，ChatStreamMetricsBarLive
// 改引纯函数）；它的 MessagesService.streamUnits 取件（chatMessages 行）随该行 owner
// 切 registry，替身暂留 impl mock 形态；屏幕本体已切 registry 取件（chatMessages 槽），
// manager 仍按用例经 mockManager 注入。
jest.mock('../src/lib/service/chat/impl/messages.service', () => ({
    MessagesService: {streamUnits: () => mockManager},
}));

/** 屏幕与 MetricDetailSheet 已切 registry 取件（spec §10.4）：Container.get 接
 *  fake-services 槽。富文本偏好替身同语义返回 false（richText 关，旧 holder mock
 *  口径不变）；usageStats 槽承接 metric-detail-sheet 用例的自取 stub。 */
jest.mock('../src/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

import {fakeServices} from '../test-utils/fake-services';
fakeServices('chatMessages', {streamUnits: () => mockManager, listBySession: jest.fn(async () => ({kind: 'completed' as const, value: []}))});
fakeServices('chatConfig', {richText: {read: async () => false}});
fakeServices('usageStats', {service: {getSessionUsageDetail: mockGetSessionUsageDetail}});

jest.mock('@react-navigation/native', () => ({
    useNavigation: () => mockNavigation,
    useRoute: () => ({
        params: {
            projectId: 'p1',
            sessionId: 'child-1',
            parentSessionId: 's1',
        },
    }),
}));

jest.mock('../src/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#000',
            text: '#111',
            textSecondary: '#ccc',
            textTertiary: '#999',
            danger: '#f00',
            border: '#222',
        },
    }),
}))

jest.mock('../src/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#000',
            text: '#111',
            textSecondary: '#ccc',
            textTertiary: '#999',
            danger: '#f00',
            border: '#222',
        },
    }),
}));

// AppModal 走 RN 原生 Modal，jest 环境渲染不出内容，换透传 View
// （metric-detail-sheet 起指标条挂 MetricDetailSheet，范式同
// directory-rule-sheet.test）。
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

jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: jest.fn()}),
}));

jest.mock('../src/components/app/novel-master-context', () => ({
    useNovelMaster: () => ({appUi: null}),
}));

// 指标条链路之外的哑元：webview 引擎不属本套件覆盖面。
// 工厂内 require（jest.mock 提升到 import 之前，工厂引用模块级绑定会报
// "Invalid variable access"）。
// transcript-converge 后子会话屏改用统一宿主 ChatConversationWebView
// （transcriptOnly 变体），旧的 ChatTranscriptWebView 已退役。
// 哑组件**记录 props**：`transcriptOnly` 变体本身零断言时，宿主哪天真忘了传这个
// 位（退回主对话形态：无 dock 时多出全选/粘贴死按钮、还判降级横幅）不会有任何
// 红灯。渲染仍返 null，与旧哑元同形态，不干扰本套件的指标条断言。
jest.mock('../src/components/chat/ChatConversationWebView', () => {
    const ReactModule = require('react');
    return {
        // 两个形参（props / ref）都给上：forwardRef 的 render 函数少一个形参时
        // React 会打一条 console.error 警告，噪音掩盖真失败。
        ChatConversationWebView: ReactModule.forwardRef(
            (props: Record<string, unknown>, _ref: unknown) => {
                mockChatWebViewProps.push(props);
                return null;
            },
        ),
    };
});

import {SubagentSessionScreen} from '../src/screens/chat/SubagentSessionScreen';
import {promptTurnDetailSlot} from '../src/lib/hooks/prompt/prompt-turn-callback';

function buildHarness(): {
    manager: SessionStreamUnitManager;
    eventBus: SimpleEventBus;
} {
    const eventBus = new SimpleEventBus();
    // runRepository 假件（R14 run 单元服务收核心）：写通/中止成员记录器——缺失会让
    // child-created 处理器的 appendWritethroughSnapshot 抛错打断 notifyChanged，屏不刷新。
    const runRepository = {
        canAcceptRun: jest.fn(() => true),
        acceptRun: jest.fn(),
        isSessionRunActive: jest.fn(() => false),
        hydrateRunStates: jest.fn(async () => ({interruptedRows: [], settledRows: []})),
        markRunStarted: jest.fn(),
        recordRunState: jest.fn(),
        writeThroughRunState: jest.fn(),
        flushRunState: jest.fn(),
        settleRunState: jest.fn(),
        forgetRunState: jest.fn(),
        cancelRun: jest.fn(async () => undefined),
        writeSessionFinalRate: jest.fn(),
    };
    // 对象装配拍板②：manager 七依赖改类内取值属性经登记表现取，harness 逐槽给替身；
    // 构造函数清空，宽限销毁时长（本套件钉住 30s，与生产缺省同值）与估算器工厂
    // 一并收进登记槽。
    fakeServices('eventBus', eventBus);
    fakeServices('runRepository', runRepository);
    // 错误通道迁移后 sessions/projects 读口走 Result：queryById / getById（旧 get 已收敛）。
    fakeServices('sessions', {queryById: async () => ({ok: true as const, value: {id: CHILD_SESSION_ID, title: '子会话'}})});
    fakeServices('projects', {getById: async () => ({ok: true as const, value: {id: 'p1', name: '项目'}})});
    // 消息读口已收敛 queryByParams 单口（返回 Result 空集；旧 listBySession/Tail/Page 已退役）。
    fakeServices('messages', {
        queryByParams: jest.fn(async () => ({ok: true as const, value: [] as unknown[]})),
    });
    // run 入口住 agentRunManager 行（同层依赖整改②）：manager 经 .run 触达，本套件不发起 run。
    fakeServices('agentTurn', {run: jest.fn()});
    fakeServices('notifications', {registerTapHandling: jest.fn(() => jest.fn()), navigateToChatTab: jest.fn(), startKeepAliveService: jest.fn(async () => undefined), stopKeepAliveService: jest.fn(async () => undefined), notifyRunFinished: jest.fn(async () => undefined)});
    // 构造参数整改：旋钮与估算器工厂收进登记槽（yieldQuantum 同步 mock——fake timers
    // 下无需真实定时器；宽限期钉住 30s；估算器工厂给 gpt 起点权重）。
    fakeServices('streamUnitTuning', {settledGraceMs: 30_000, yieldQuantum: async () => undefined});
    fakeServices('tokenEstimatorFactory', {createForSession: () => StreamTokenEstimator.create(TOKEN_ESTIMATE_START_RATES)});
    const manager = new SessionStreamUnitManager();
    manager.markHydrated();
    return {manager, eventBus};
}

/** 挂载子会话屏并收集全部 Text 文案（异步水合 flush 后返回）。 */
async function renderScreen(): Promise<{
    texts: string[];
    unmount: () => void;
}> {
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        tree = TestRenderer.create(<SubagentSessionScreen />);
    });
    const texts = tree.root
        .findAllByType(Text)
        .map(node =>
            Array.isArray(node.props.children)
                ? node.props.children.join('')
                : String(node.props.children),
        );
    return {
        texts,
        unmount: () => {
            act(() => {
                tree.unmount();
            });
        },
    };
}

/** 某段文案在屏上出现的次数（C-4 的单标识断言用）。 */
function countText(texts: string[], target: string): number {
    return texts.filter(text => text === target).length;
}

/** 推进消费型 run：RUN_STARTED + 若干带间隔的 delta。 */
function driveConsumptiveRun(eventBus: SimpleEventBus, deltaCount = 6): void {
    eventBus.publish(EVENT_AGENT_RUN_STARTED, {
        sessionId: CHILD_SESSION_ID,
        projectId: 'p1',
        runId: 'rc',
    });
    for (let i = 0; i < deltaCount; i += 1) {
        eventBus.publish(EVENT_AGENT_STREAM_TEXT_DELTA, {
            sessionId: CHILD_SESSION_ID,
            runId: 'rc',
            blockIndex: 0,
            text: 'x'.repeat(50),
        });
        jest.advanceTimersByTime(250);
    }
}

function finishRun(eventBus: SimpleEventBus): void {
    eventBus.publish(EVENT_AGENT_RUN_FINISHED, {
        sessionId: CHILD_SESSION_ID,
        projectId: 'p1',
        runId: 'rc',
        stopReason: 'end_turn',
    } as never);
}

describe('SubagentSessionScreen 指标条渲染（G-2）', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        CoreServices.get('agentActivityService').decrement();
    });

    afterEach(() => {
        mockManager?.dispose();
        mockManager = undefined;
        mockGetSessionUsageDetail.mockClear();
        mockChatWebViewProps.length = 0;
        mockNavigate.mockClear();
        jest.useRealTimers();
        CoreServices.get('agentActivityService').decrement();
    });

    it('transcript-converge: 子会话屏以统一宿主的 transcriptOnly 变体装配', async () => {
        const h = buildHarness();
        mockManager = h.manager;
        driveConsumptiveRun(h.eventBus, 3);

        const {unmount} = await renderScreen();
        // 真传了变体位：子会话屏无 dock，漏传就退化成主对话形态（多两项死按钮 +
        // 误判降级横幅），而这种退化在屏上**看不出来**——所以必须在这里钉住。
        expect(mockChatWebViewProps.length).toBeGreaterThan(0);
        for (const props of mockChatWebViewProps) {
            expect(props.transcriptOnly).toBe(true);
            // T-SP28 / P2-18c：流式投影 props 必须真传到宿主（漏传 = 子会话屏没有
            // 流式正文）。只断言 defined/instanceof 会被 `streamingRows={[]}` 或空
            // Map 骗过——这里钉住 driveConsumptiveRun 产出的当前 streaming 行本身。
            const streamingRows = props.streamingRows as Array<
                Record<string, unknown>
            >;
            expect(Array.isArray(streamingRows)).toBe(true);
            expect(streamingRows.length).toBeGreaterThan(0);
            expect(streamingRows[streamingRows.length - 1]?.status).toBe('streaming');
            expect(props.streamRowIds).toBeInstanceOf(Map);
        }
        // 变体位与主对话形态的关键分野：宿主不收 composer 域 props（子会话屏没有
        // 输入框，全套 composer* 传下去也只是把 dock 判成「该变体没有」）。
        expect(
            mockChatWebViewProps.some(props => props.composerHasModel !== undefined),
        ).toBe(false);
        unmount();
    });

    it('活跃：消费型 run 运行中显示「生成中 · 输出 N tok」', async () => {
        const h = buildHarness();
        mockManager = h.manager;
        driveConsumptiveRun(h.eventBus, 3);

        const {texts, unmount} = await renderScreen();
        expect(texts.join(' | ')).toContain('生成中');
        // 起点权重：150 个 latin × 0.2272 = 34.08 → 展示取整 34。
        expect(texts.join(' | ')).toContain('输出 34 tok');
        expect(texts.join(' | ')).not.toContain('上次生成');
        unmount();
    });

    it('终态：FINISHED 后冻结为「上次生成 · 历时 · 输出 N tok · N tok/s」', async () => {
        const h = buildHarness();
        mockManager = h.manager;
        driveConsumptiveRun(h.eventBus, 6);
        finishRun(h.eventBus);

        const {texts, unmount} = await renderScreen();
        const line = texts.join(' | ');
        expect(line).toContain('上次生成');
        expect(line).toContain('输出 68 tok'); // 起点权重 300 个 latin × 0.2272 = 68.16
        expect(line).toMatch(/\d+(\.\d)? tok\/s/);
        expect(line).not.toContain('生成中');
        unmount();
    });

    it('中断（指标条可见）：「已中断」只在条上出现一次（不叠屏级横幅）', async () => {
        const h = buildHarness();
        mockManager = h.manager;
        // 重启水合现场：run 被杀 → interrupted 单元（常驻，无 settled 投影）。
        const unit = h.manager.adoptInterruptedUnit(CHILD_SESSION_ID, 'p1');
        unit.hydrateFromRunState({
            runId: 'rc-old',
            startedAtMs: 1_000,
            settledAtMs: 4_000,
            metrics: {
                textChars: 100,
                thinkingChars: 0,
                completionTokens: 30,
                tokenSource: 'usage',
            },
            partialBlocks: [{type: 'text', text: '中断正文'}],
            pendingChildren: [],
        });

        const {texts, unmount} = await renderScreen();
        // C-4：屏级横幅与指标条徽标不再同时出现——「已中断」恰好一次。
        expect(countText(texts, '已中断')).toBe(1);
        expect(texts.join(' | ')).toContain('上次生成');
        expect(texts.join(' | ')).toContain('输出 30 tok');
        unmount();
    });

    it('中断（指标条不可见）：「已中断」由屏级横幅兜底，仍是单标识', async () => {
        const h = buildHarness();
        mockManager = h.manager;
        // starting 阶段被杀：起点与指标皆零 → 指标条全零守卫不渲染。
        const unit = h.manager.adoptInterruptedUnit(CHILD_SESSION_ID, 'p1');
        unit.hydrateFromRunState({
            runId: '',
            startedAtMs: 0,
            settledAtMs: 4_000,
            metrics: {
                textChars: 0,
                thinkingChars: 0,
                completionTokens: 0,
                tokenSource: 'heuristic',
            },
            partialBlocks: [],
            pendingChildren: [],
        });

        const {texts, unmount} = await renderScreen();
        expect(countText(texts, '已中断')).toBe(1);
        expect(texts.join(' | ')).not.toContain('上次生成');
        unmount();
    });

    it('metric-detail-sheet：指标条可点开用量 sheet，数据按子会话自身 sessionId 统计', async () => {
        const h = buildHarness();
        mockManager = h.manager;
        // 冻结指标现场：指标条可见 → 详情入口存在。
        const unit = h.manager.adoptInterruptedUnit(CHILD_SESSION_ID, 'p1');
        unit.hydrateFromRunState({
            runId: 'rc-old',
            startedAtMs: 1_000,
            settledAtMs: 4_000,
            metrics: {
                textChars: 100,
                thinkingChars: 0,
                completionTokens: 30,
                tokenSource: 'usage',
            },
            partialBlocks: [{type: 'text', text: '中断正文'}],
            pendingChildren: [],
        });
        // 错误通道迁移二期后走 Result（sheet 侧 `!ok` 即 throw）。详情 DTO 已无
        // totals（T-MS4）；占用行读数走 contextUsage——子会话 sheet 能显示占用（T-MS1）。
        mockGetSessionUsageDetail.mockResolvedValue({
            ok: true,
            value: {
                last: {
                    seq: 2,
                    modelName: 'gpt-x',
                    provider: 'openai',
                    promptTokens: 50,
                    completionTokens: 20,
                    cacheReadTokens: null,
                    cacheCreationTokens: null,
                    atMs: 1,
                },
                visibleMessageCount: 3,
                toolUseCount: 1,
                contextUsage: {tokenCount: 3_000, contextWindow: 32_000, source: 'provider'},
            },
        });

        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(<SubagentSessionScreen />);
        });
        const pressable = tree.root.find(
            node =>
                node.props?.accessibilityRole === 'button' &&
                typeof node.props?.onPress === 'function' &&
                Array.isArray(node.props?.style) === false, // 指标条 Pressable（屏上还有停止按钮等）
        );
        await act(async () => {
            pressable.props.onPress();
        });
        // 数据按子会话自身 sessionId（child-1）统计，非父会话。
        expect(mockGetSessionUsageDetail).toHaveBeenCalledWith(CHILD_SESSION_ID);
        const texts = tree.root
            .findAllByType(Text)
            .map(node => String(node.props.children));
        expect(texts.join()).toContain('用量详情');
        expect(texts.join()).toContain('gpt-x');
        // T-MS1：子会话 sheet 的占用行显示自取的 contextUsage（服务商档）。
        // 行的 label/value 是两个 Text 节点（Row 组件形态），join 须用空串连才拼得上
        // 「上下文占用」+「服务商 = …」（同波 metric-detail-sheet.test 的同款断言口径）。
        expect(texts.join('')).toContain('上下文占用服务商 = 3k / 32k (9%)');
        act(() => {
            tree.unmount();
        });
    });
});

describe('SubagentSessionScreen 卡片点击 handler 装配（子会话点卡片进预览）', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        CoreServices.get('agentActivityService').decrement();
    });

    afterEach(() => {
        mockManager?.dispose();
        mockManager = undefined;
        mockGetSessionUsageDetail.mockClear();
        mockChatWebViewProps.length = 0;
        mockNavigate.mockClear();
        jest.useRealTimers();
        CoreServices.get('agentActivityService').decrement();
    });

    /** 挂一次屏并返回最后一次 webview 收到的 props + 事件总线（驱动重渲染）。 */
    async function renderAndGetProps(): Promise<{
        props: Record<string, unknown>;
        eventBus: SimpleEventBus;
        unmount: () => void;
    }> {
        const h = buildHarness();
        mockManager = h.manager;
        driveConsumptiveRun(h.eventBus, 3);
        const {unmount} = await renderScreen();
        return {
            props: mockChatWebViewProps[mockChatWebViewProps.length - 1],
            eventBus: h.eventBus,
            unmount,
        };
    }

    it('回归护栏：onOpenToolResult / onOpenSkillDetail 都有传（漏传=点了没反应）', async () => {
        // 事故根因：本屏曾只传 onOpenToolFile/onLinkClick/onOpenSubagentSession，
        // 桥消息里的 openToolResult/openSkillDetail 被宿主 `?.()` 可选调用静默吞掉。
        const {props, unmount} = await renderAndGetProps();
        expect(props.onOpenToolResult).toBeInstanceOf(Function);
        expect(props.onOpenSkillDetail).toBeInstanceOf(Function);
        unmount();
    });

    it('两个 handler 是稳定引用（重渲染后仍是同一个函数，webview 不重挂）', async () => {
        // ChatConversationWebView 的 memo 比较器不比 handler prop，靠稳定引用兜底：
        // handler 写成内联箭头函数就会每次渲染换引用，整块 webview 跟着重挂。
        const h = buildHarness();
        mockManager = h.manager;
        driveConsumptiveRun(h.eventBus, 3);
        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(<SubagentSessionScreen />);
        });
        const first = mockChatWebViewProps[mockChatWebViewProps.length - 1];
        await act(async () => {
            tree.update(<SubagentSessionScreen />);
        });
        const last = mockChatWebViewProps[mockChatWebViewProps.length - 1];
        expect(mockChatWebViewProps.length).toBeGreaterThan(1);
        expect(last.onOpenToolResult).toBe(first.onOpenToolResult);
        expect(last.onOpenSkillDetail).toBe(first.onOpenSkillDetail);
        act(() => {
            tree.unmount();
        });
    });

    it('onOpenToolResult：带 inputJson → 写两段 body 并跳 PromptTurnDetail', async () => {
        const {props, unmount} = await renderAndGetProps();
        const handler = props.onOpenToolResult as (payload: {
            title: string;
            content: string;
            inputJson?: string;
        }) => void;
        act(() => {
            handler({
                title: 'curl',
                content: 'HTTP 200',
                inputJson: '{\n  "url": "https://example.com"\n}',
            });
        });
        expect(mockNavigate).toHaveBeenCalledWith('PromptTurnDetail', {
            title: 'curl',
            turnId: 'tool-result-curl',
        });
        // 正文走模块级单例（不进路由参数），读走即清。
        expect(promptTurnDetailSlot.take()).toEqual({
            title: 'curl',
            body: '【输入】\n{\n  "url": "https://example.com"\n}\n\n【输出】\nHTTP 200',
        });
        unmount();
    });

    it('onOpenToolResult：无 inputJson → body 就是纯 content（旧行为不变）', async () => {
        const {props, unmount} = await renderAndGetProps();
        const handler = props.onOpenToolResult as (payload: {
            title: string;
            content: string;
            inputJson?: string;
        }) => void;
        act(() => {
            handler({title: 'search', content: '结果正文'});
        });
        expect(promptTurnDetailSlot.take()).toEqual({title: 'search', body: '结果正文'});
        unmount();
    });

    it('onOpenSkillDetail：project 域缺 projectId → 用 route.params 的项目补齐', async () => {
        const {props, unmount} = await renderAndGetProps();
        const handler = props.onOpenSkillDetail as (ref: {
            domain: 'global' | 'project';
            name: string;
            projectId?: string;
        }) => void;
        act(() => {
            handler({domain: 'project', name: 'my-skill'});
        });
        expect(mockNavigate).toHaveBeenCalledWith('SkillDetail', {
            domain: 'project',
            name: 'my-skill',
            projectId: 'p1',
        });
        unmount();
    });

    it('onOpenSkillDetail：global 域不带 projectId', async () => {
        const {props, unmount} = await renderAndGetProps();
        const handler = props.onOpenSkillDetail as (ref: {
            domain: 'global' | 'project';
            name: string;
            projectId?: string;
        }) => void;
        act(() => {
            handler({domain: 'global', name: 'my-skill'});
        });
        expect(mockNavigate).toHaveBeenCalledWith('SkillDetail', {
            domain: 'global',
            name: 'my-skill',
        });
        unmount();
    });
});

/**
 * F-B4：子会话屏的两处兜底。
 * ① 挂载时按 force 回源加载尾部——复用场景下 unit 可能是宽限期内第二次重建的，
 *    首轮缓存不能直接用；② 把 unitView.pendingChildrenByTitle 传给 WebView，
 *    否则子会话里新发的孙任务 pending 卡在「执行中」不可点。
 */
describe('F-B4 子会话屏兜底：force 回源 + 孙任务 pending 映射注入', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        CoreServices.get('agentActivityService').decrement();
    });

    afterEach(() => {
        mockManager?.dispose();
        mockManager = undefined;
        mockGetSessionUsageDetail.mockClear();
        mockChatWebViewProps.length = 0;
        mockNavigate.mockClear();
        jest.useRealTimers();
    });

    it('挂载即 force 加载尾部，并把 pendingChildrenByTitle 传给 WebView', async () => {
        const h = buildHarness();
        mockManager = h.manager;
        const loadSpy = jest.spyOn(h.manager, 'loadSessionTailMessages');
        driveConsumptiveRun(h.eventBus, 2);

        const {unmount} = await renderScreen();
        expect(loadSpy).toHaveBeenCalledWith(CHILD_SESSION_ID, {force: true});

        // 子会话里再派一个孙任务：登记进 pendingChildrenByTitle，屏幕必须把它带下去
        h.eventBus.publish(EVENT_SUBAGENT_CHILD_SESSION_CREATED, {
            parentSessionId: CHILD_SESSION_ID,
            projectId: 'p1',
            childSessionId: 'grand-1',
            title: '孙任务',
        } as never);
        await act(async () => {
            jest.advanceTimersByTime(10);
        });

        const latest = mockChatWebViewProps[mockChatWebViewProps.length - 1];
        expect(latest.pendingSubagentSessions).toBeInstanceOf(Map);
        expect(
            (latest.pendingSubagentSessions as Map<string, string>).get('孙任务'),
        ).toBe('grand-1');
        unmount();
    });
});

/** 造一条可用的只手写投影视图（屏幕只消费视图字段，不关心单元内部状态机）。 */
function makeUnitView(
    overrides: Partial<SessionStreamUnitView>,
): SessionStreamUnitView {
    return {
        sessionId: CHILD_SESSION_ID,
        projectId: 'p1',
        status: 'idle',
        runId: null,
        settledAtMs: null,
        metrics: {
            textChars: 0,
            thinkingChars: 0,
            completionTokens: 0,
            tokenSource: 'heuristic',
        },
        startedAtMs: 0,
        elapsedMs: null,
        partialBlocks: [],
        streamRows: [],
        streamRowIds: new Map<string, string>(),
        pendingChildren: [],
        pendingChildrenByTitle: new Map<string, string>(),
        messages: [],
        hasMoreMessages: false,
        loadingMoreMessages: false,
        ...overrides,
    };
}

function makeAssistantMessage(id: string): ChatMessageData {
    return {
        id,
        sessionId: CHILD_SESSION_ID,
        seq: 1,
        role: 'assistant',
        content: `正文-${id}`,
        createdAtMs: 1_000,
    } as unknown as ChatMessageData;
}

/**
 * CR1 消费侧接线（P1-3 / P2-5 / P2-18c）。
 *
 * 这三条都在锁「屏幕从 manager 视图取的到底是什么」：单元空 Map 不得遮住
 * idle 交接映射、单元空消息面不得清空转录、流式 props 必须带内容而不只是
 * 有个空壳。
 */
describe('SubagentSessionScreen 消费侧投影接线（P1-3/P2-5/P2-18c）', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        CoreServices.get('agentActivityService').decrement();
    });

    afterEach(() => {
        mockManager?.dispose();
        mockManager = undefined;
        mockGetSessionUsageDetail.mockClear();
        mockChatWebViewProps.length = 0;
        mockNavigate.mockClear();
        jest.useRealTimers();
        CoreServices.get('agentActivityService').decrement();
    });

    function installManager(manager: SessionStreamUnitManager): void {
        mockManager = manager;
    }

    it('P2-18c：streamingRows/streamRowIds 的内容真传到宿主（不止 defined/instanceof）', async () => {
        const h = buildHarness();
        installManager(h.manager);
        const streamRows: readonly SessionStreamMessageProjection[] = [
            {
                streamId: 'st-1',
                status: 'streaming',
                blocks: [
                    {type: 'thinking', text: '流式思考'},
                    {type: 'text', text: '流式正文'},
                ],
                messageId: null,
            },
        ];
        const rowIds = new Map([['db-1', 'st-1']]);
        jest.spyOn(h.manager, 'snapshot').mockReturnValue(
            makeUnitView({
                status: 'running',
                runId: 'rc',
                startedAtMs: 1_000,
                streamRows,
                streamRowIds: rowIds,
                messages: [makeAssistantMessage('db-1')],
            }),
        );

        const {unmount} = await renderScreen();
        const props = mockChatWebViewProps[mockChatWebViewProps.length - 1]!;
        const passedRows = props.streamingRows as Array<Record<string, unknown>>;
        expect(passedRows).toHaveLength(1);
        expect(passedRows[0]?.streamId).toBe('st-1');
        expect(passedRows[0]?.status).toBe('streaming');
        expect(passedRows[0]?.text).toBe('流式正文');
        expect(passedRows[0]?.thinking).toBe('流式思考');
        const passedIds = props.streamRowIds as ReadonlyMap<string, string>;
        expect(passedIds).toBeInstanceOf(Map);
        expect(passedIds.size).toBe(1);
        expect(passedIds.get('db-1')).toBe('st-1');
        unmount();
    });

    it('P1-3：单元 streamRowIds 是空 Map 时不遮蔽 idle 交接映射', async () => {
        const h = buildHarness();
        installManager(h.manager);
        jest.spyOn(h.manager, 'snapshot').mockReturnValue(
            makeUnitView({
                status: 'running',
                runId: 'rc',
                startedAtMs: 1_000,
                messages: [makeAssistantMessage('db-a')],
                // 新单元刚建立：空 Map（不是 null）——旧写法 `unit ?? idle` 会选中它。
                streamRowIds: new Map<string, string>(),
            }),
        );
        jest.spyOn(h.manager, 'readMessagesSnapshot').mockReturnValue({
            messages: [makeAssistantMessage('db-a')],
            hasMoreMessages: false,
            loadingMoreMessages: false,
            streamRowIds: new Map([['db-a', 'st-a']]),
        });

        const {unmount} = await renderScreen();
        const props = mockChatWebViewProps[mockChatWebViewProps.length - 1]!;
        const passedIds = props.streamRowIds as ReadonlyMap<string, string>;
        expect(passedIds.size).toBe(1);
        expect(passedIds.get('db-a')).toBe('st-a');
        unmount();
    });

    it('P2-5：单元消息面为空（二轮替换的中间态）时回落本地消息，不发空转录', async () => {
        const h = buildHarness();
        installManager(h.manager);
        const history = [makeAssistantMessage('db-hist')];
        jest
            .spyOn(h.manager, 'snapshot')
            .mockReturnValue(makeUnitView({status: 'starting'}));
        jest.spyOn(h.manager, 'loadSessionTailMessages').mockResolvedValue(Result.ok(history));

        const {texts, unmount} = await renderScreen();
        expect(texts.join(' | ')).not.toContain('子会话暂无消息');
        const props = mockChatWebViewProps[mockChatWebViewProps.length - 1]!;
        expect(props.messages).toEqual(history);
        unmount();
    });
});
