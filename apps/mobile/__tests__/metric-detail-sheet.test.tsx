/**
 * MetricDetailSheet（mobile，metric-detail-sheet Step 4，T-MD5）：
 * - 打开自取：visible 翻真调 Container.get().usageStats.service.getSessionUsageDetail(sessionId)，
 *   加载态「加载中…」→ 数据落地渲染两段（最近请求 / 会话累计）；
 * - cache_creation 缺失（协议无此概念）显示「—」；命中率复用统计页公式；
 * - 空态：last 为 null 出占位行（会话累计输入/输出已随 totals 移除，
 *   2026-09-29 拍板——含 hidden 的累计对用户无意义）；
 * - 「上下文占用」行读数取详情 DTO 的 contextUsage（T-MS1），标签两档
 *   「服务商 =」/「启发式 ≈」（TokenFormat sourceBadge + contextUsageLabel 单源）；
 * - visible=false 不触取数。
 *
 * mock 范式照 directory-rule-sheet.test.tsx（AppModal 换透传 View）；
 * 组件已切 registry 取件（Container.get('usageStats')），测试按槽给替身（spec §10.1）。
 *
 * @module test/metric-detail-sheet
 */
import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Text} from 'react-native';
import {Result, type AppError} from '@novel-master/core/common';
import type {SessionUsageDetail} from '@novel-master/core/service/chat';
import {fakeServices} from '../test-utils/fake-services';

const mockGetSessionUsageDetail = jest.fn<(sessionId: string) => Promise<Result<SessionUsageDetail, AppError>>>();

jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

fakeServices('usageStats', {service: {getSessionUsageDetail: mockGetSessionUsageDetail}});

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#fff',
            bgSecondary: '#eee',
            surface: '#f8f8f8',
            surfaceElevated: '#f0f0f0',
            text: '#111',
            textSecondary: '#666',
            textTertiary: '#999',
            border: '#ccc',
            primary: '#007aff',
            danger: '#f00',
        },
    }),
}));

// AppModal 走 RN 原生 Modal，jest 环境渲染不出内容，换透传 View。
jest.mock('@/ui/dialog/AppModal', () => {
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
import {MetricDetailSheet} from '@/components/usage-stats/MetricDetailSheet';
// eslint-disable-next-line import/first
import {ChatStreamMetricsBar} from '@/components/chat/ChatStreamMetricsBar';

/** 与 AgentStreamMetricsView 同构的最小指标（文案可渲染即可）。 */
const METRICS = {
    running: false,
    elapsedMs: 1500,
    completionTokens: 10,
    tokenSource: 'usage' as const,
    tokensPerSecond: null,
};

const DETAIL: SessionUsageDetail = {
    last: {
        seq: 7,
        modelName: 'claude-x',
        provider: 'anthropic',
        promptTokens: 1000,
        completionTokens: 4200,
        cacheReadTokens: 2048,
        // 协议缺失（openai/gemini 类）→ 展示「—」
        cacheCreationTokens: null,
        atMs: 1_800_000_000_000,
    },
    visibleMessageCount: 11,
    toolUseCount: 4,
    // 有基线（最新带 usage 的可见助手消息）→ 服务商档。
    contextUsage: {tokenCount: 24_000, contextWindow: 128_000, source: 'provider'},
};

/** 渲染 sheet 并 flush 异步取数，返回文案全集与 unmount。 */
async function renderSheet(
    props: Partial<React.ComponentProps<typeof MetricDetailSheet>> = {},
): Promise<{texts: string[]; tree: TestRenderer.ReactTestRenderer}> {
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        tree = TestRenderer.create(
            <MetricDetailSheet
                visible
                sessionId="s1"
                onClose={jest.fn()}
                {...props}
            />,
        );
    });
    const texts = tree.root
        .findAllByType(Text)
        .map(node =>
            Array.isArray(node.props.children)
                ? node.props.children.join('')
                : String(node.props.children),
        );
    return {texts, tree};
}

describe('MetricDetailSheet (mobile) — 打开自取与两段渲染', () => {
    it('visible 翻真时按 sessionId 自取一次，渲染最近请求段（cache_creation 缺失出「—」）', async () => {
        // 错误通道迁移二期后走 Result（`!ok` 即 throw）。
        mockGetSessionUsageDetail.mockResolvedValue(Result.ok(DETAIL));
        const {texts} = await renderSheet();
        expect(mockGetSessionUsageDetail).toHaveBeenCalledWith('s1');
        expect(mockGetSessionUsageDetail).toHaveBeenCalledTimes(1);
        const line = texts.join('');
        expect(line).toContain('用量详情');
        expect(line).toContain('claude-x');
        expect(line).toContain('输入');
        expect(line).toContain('缓存读取');
        // cache_creation 为 null：值列是「—」而非 0。
        expect(line).toContain('缓存写入—');
        // 命中率 = 2048 / (1000+2048) ≈ 67%（统计页同公式）。
        expect(line).toContain('缓存命中率67%');
    });

    it('会话累计段：可见消息数 / 工具调用（累计输入输出与口径脚注已移除）', async () => {
        // 错误通道迁移二期后走 Result（`!ok` 即 throw）。
        mockGetSessionUsageDetail.mockResolvedValue(Result.ok(DETAIL));
        const {texts} = await renderSheet();
        const line = texts.join('');
        expect(line).toContain('消息数（可见）11');
        expect(line).toContain('工具调用4');
        // 口径脚注两行（footnote_visible / footnote_recent）已随解释性小字清理移除（2026-12-04）。
        expect(line).not.toContain('消息数为可见口径');
        expect(line).not.toContain('最近请求为单步真值');
        // 累计输入/输出行已随 totals 字段移除（2026-09-29 拍板）——负向断言锁死。
        expect(line).not.toContain('累计输入');
        expect(line).not.toContain('累计输出');
    });

    it('「上下文占用」行读数取自取详情的 contextUsage，服务商档带窗口出「服务商 = 计数 / 窗口 (占比)」', async () => {
        // 错误通道迁移二期后走 Result（`!ok` 即 throw）。
        mockGetSessionUsageDetail.mockResolvedValue(Result.ok(DETAIL));
        const {texts} = await renderSheet();
        // 24k / 128k = 18.75% → 19%（contextUsageLabel 与 chip 同一单源）。
        expect(texts.join('')).toContain('上下文占用服务商 = 24k / 128k (19%)');
    });

    it('启发式档：无基线出「启发式 ≈」，未知窗口退纯计数', async () => {
        mockGetSessionUsageDetail.mockResolvedValue(Result.ok<SessionUsageDetail>({last: null, visibleMessageCount: 0, toolUseCount: 0, contextUsage: {tokenCount: 16_400, contextWindow: null, source: 'heuristic'}}));
        const {texts} = await renderSheet();
        expect(texts.join('')).toContain('上下文占用启发式 ≈ 16.4k tokens');
    });

    it('空态：last 为 null 出占位行，新会话启发式读数 0 不出「—」', async () => {
        mockGetSessionUsageDetail.mockResolvedValue(Result.ok<SessionUsageDetail>({last: null, visibleMessageCount: 0, toolUseCount: 0, contextUsage: {tokenCount: 0, contextWindow: null, source: 'heuristic'}}));
        const {texts} = await renderSheet();
        const line = texts.join('');
        expect(line).toContain('暂无请求记录');
        expect(line).toContain('上下文占用启发式 ≈ 0 tokens');
    });

    it('加载态：promise 未落地时显示「加载中…」', async () => {
        let resolveDetail: (value: Result<SessionUsageDetail, AppError>) => void = () => undefined;
        mockGetSessionUsageDetail.mockImplementation(
            () =>
                new Promise<Result<SessionUsageDetail, AppError>>(resolve => {
                    resolveDetail = resolve;
                }),
        );
        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(
                <MetricDetailSheet visible sessionId="s1" onClose={jest.fn()} />,
            );
        });
        const pendingTexts = tree.root
            .findAllByType(Text)
            .map(node => String(node.props.children));
        expect(pendingTexts.join()).toContain('加载中');
        await act(async () => {
            resolveDetail(Result.ok(DETAIL));
        });
        const readyTexts = tree.root
            .findAllByType(Text)
            .map(node => String(node.props.children));
        expect(readyTexts.join()).toContain('claude-x');
    });

    it('visible=false 不触取数', async () => {
        mockGetSessionUsageDetail.mockClear();
        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(
                <MetricDetailSheet
                    visible={false}
                    sessionId="s1"
                    onClose={jest.fn()}
                />,
            );
        });
        expect(mockGetSessionUsageDetail).not.toHaveBeenCalled();
        act(() => {
            tree.unmount();
        });
    });

    it('sheet 触发：指标条 Pressable onPress 打开 sheet（Bar → Sheet 装配）；弹窗开关不改指标条 metrics props', async () => {
        // 错误通道迁移二期后走 Result（`!ok` 即 throw）。
        mockGetSessionUsageDetail.mockResolvedValue(Result.ok(DETAIL));
        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(<TriggerHarness />);
        });
        const pressables = tree.root.findAll(
            node => node.props?.accessibilityRole === 'button' && node.props?.onPress,
        );
        expect(pressables.length).toBeGreaterThan(0);
        await act(async () => {
            pressables[0].props.onPress();
        });
        const texts = tree.root
            .findAllByType(Text)
            .map(node => String(node.props.children));
        expect(texts.join()).toContain('用量详情');
        expect(texts.join()).toContain('claude-x');
        // 指标条 metrics props 未变（引用不变——弹窗状态独立 state，
        // 不污染指标条渲染入参，250ms tick 隔离不破，T-MD5）。
        const bar = tree.root.findByType(ChatStreamMetricsBar);
        expect(bar.props.metrics).toBe(METRICS);
    });
});

/** 触发装配的最小 harness：Bar onPress → sheet visible（Live 层同构）。 */
function TriggerHarness() {
    const [open, setOpen] = React.useState(false);
    return (
        <>
            <ChatStreamMetricsBar metrics={METRICS} onPress={() => setOpen(true)} />
            <MetricDetailSheet
                visible={open}
                sessionId="s1"
                onClose={() => setOpen(false)}
            />
        </>
    );
}
