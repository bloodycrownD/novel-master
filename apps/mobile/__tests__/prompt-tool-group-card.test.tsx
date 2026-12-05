/**
 * T-MP2/T-MP4：工具组卡（默认收起 / 展开两格 / 三状态色文案 / 丢失占位）
 * 与叶子卡（限行预览、无 kind 小标题）的渲染与全屏载荷。
 *
 * tool use 格预览走 core `formatToolUsePreviewJson`——这里 mock 成带标记的桩
 * （`shrink:<原文>`），只断言「预览确实经过了收缩函数」（契约）；函数自身的
 * 截断行为由 core 侧单测覆盖（真模块链牵 domain 全家，不适合在本 UI 套件拉起）。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import type {
    PromptToolGroupCardData,
    PromptTextCardData,
} from '@novel-master/core/prompt';
import {PromptToolGroupCard} from '@/lib/components/prompt/PromptToolGroupCard';
import {PromptTurnLeafCard} from '@/lib/components/prompt/PromptTurnLeafCard';
import {promptTurnDetailSlot} from '@/lib/components/prompt/prompt-turn-callback';

const mockNavigate = jest.fn();
const mockOnToggle = jest.fn();

jest.mock('@novel-master/core/prompt', () => ({
    PromptPreviewTurns: {formatToolUsePreviewJson: (s: string) => `shrink:${s}`},
}));

jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({navigate: mockNavigate}),
}));

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            surface: '#fff',
            bgSecondary: '#f4f4f5',
            text: '#111',
            textSecondary: '#666',
            textTertiary: '#999',
            border: '#ccc',
            borderLight: '#ddd',
            primary: '#06c',
            success: '#34c759',
            danger: '#ff3b30',
        },
    }),
}))

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            surface: '#fff',
            bgSecondary: '#f4f4f5',
            text: '#111',
            textSecondary: '#666',
            textTertiary: '#999',
            border: '#ccc',
            borderLight: '#ddd',
            primary: '#06c',
            success: '#34c759',
            danger: '#ff3b30',
        },
    }),
}));

jest.mock('react-native', () => {
    const mockReact = require('react');
    return {
        Pressable: ({
            children,
            onPress,
            ...rest
        }: {
            children?: React.ReactNode;
            onPress?: (event?: {stopPropagation?: () => void}) => void;
        }) => mockReact.createElement('Pressable', {...rest, onPress}, children),
        StyleSheet: {create: (s: object) => s, hairlineWidth: 1},
        Text: ({children, ...rest}: {children?: React.ReactNode}) =>
            mockReact.createElement('Text', rest, children),
        View: ({children, ...rest}: {children?: React.ReactNode}) =>
            mockReact.createElement('View', rest, children),
    };
});

const OK_CARD: PromptToolGroupCardData = {
    type: 'toolGroup',
    id: 'group-tu-1',
    toolName: 'read',
    inputJson: '{\n  "path": "a.md"\n}',
    result: {toolUseId: 'tu-1', ok: true, body: '文件内容'},
    status: 'ok',
    parallel: false,
};

const ERROR_CARD: PromptToolGroupCardData = {
    ...OK_CARD,
    id: 'group-tu-2',
    status: 'error',
    result: {toolUseId: 'tu-2', ok: false, body: 'Error: 路径不存在'},
};

const LOST_CARD: PromptToolGroupCardData = {
    ...OK_CARD,
    id: 'group-tu-3',
    status: 'lost',
    result: null,
    parallel: true,
};

function renderGroup(
    card: PromptToolGroupCardData,
    expanded: boolean,
): TestRenderer.ReactTestRenderer {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(
            <PromptToolGroupCard
                card={card}
                turnId="turn-12"
                expanded={expanded}
                onToggle={mockOnToggle as (id: string) => void}
            />,
        );
    });
    return tree;
}

function press(tree: TestRenderer.ReactTestRenderer, testID: string): void {
    act(() => {
        (tree.root.findByProps({testID}).props as {onPress: (e?: unknown) => void}).onPress();
    });
}

/** 展平 StyleSheet 数组样式（RN mock 的 StyleSheet.create 是恒等函数）。 */
function flattenStyle(style: unknown): Record<string, unknown> {
    if (Array.isArray(style)) {
        return Object.assign({}, ...style.map(flattenStyle));
    }
    return (style ?? {}) as Record<string, unknown>;
}

describe('PromptToolGroupCard（T-MP2）', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        promptTurnDetailSlot.take();
    });

    it('T-MP2-1 默认收起：不挂载 use/result 两格', () => {
        const tree = renderGroup(OK_CARD, false);
        expect(() => tree.root.findByProps({testID: 'prompt-tool-group-body'})).toThrow();
        // 收起时也读得到组头工具名与状态点。
        expect(tree.root.findByProps({testID: 'prompt-tool-group-name'}).props.children).toBe('read');
        expect(tree.root.findByProps({testID: 'prompt-tool-group-dot-ok'})).toBeTruthy();
    });

    it('T-MP2-2 展开出 use/result 两格，预览限 24 行', () => {
        const tree = renderGroup(OK_CARD, true);
        const useCell = tree.root.findByProps({testID: 'prompt-tool-group-use'});
        const resultCell = tree.root.findByProps({testID: 'prompt-tool-group-result'});
        expect(useCell).toBeTruthy();
        expect(resultCell).toBeTruthy();
        // use 格 12 行（保结构截大 key 后的 JSON 需要行数看清形状），
        // result 格正文 12 行（与 use 对齐）。
        expect(
            tree.root.findByProps({testID: 'prompt-tool-group-use-preview'}).props
                .numberOfLines,
        ).toBe(24);
        expect(
            tree.root.findByProps({testID: 'prompt-tool-group-result-preview'}).props
                .numberOfLines,
        ).toBe(24);
    });

    it('T-MP2-3 三状态各有独立状态点与文案', () => {
        const label = (card: PromptToolGroupCardData) =>
            renderGroup(card, true).root.findByProps({
                testID: 'prompt-tool-group-status-label',
            }).props.children;
        expect(label(OK_CARD)).toBe('成功');
        expect(label(ERROR_CARD)).toBe('失败');
        expect(label(LOST_CARD)).toBe('丢失');
        for (const [card, status] of [
            [OK_CARD, 'ok'],
            [ERROR_CARD, 'error'],
            [LOST_CARD, 'lost'],
        ] as const) {
            expect(
                renderGroup(card, true).root.findByProps({
                    testID: `prompt-tool-group-dot-${status}`,
                }),
            ).toBeTruthy();
        }
    });

    it('T-MP2-4 悬挂 use 走「未返回结果」占位 + 「并行」徽标', () => {
        const tree = renderGroup(LOST_CARD, true);
        expect(
            tree.root.findByProps({testID: 'prompt-tool-group-result-preview'}).props
                .children,
        ).toBe('未返回结果');
        expect(tree.root.findByProps({testID: 'prompt-tool-group-parallel'})).toBeTruthy();
        // 非并行卡不挂徽标。
        expect(() =>
            renderGroup(OK_CARD, true).root.findByProps({
                testID: 'prompt-tool-group-parallel',
            }),
        ).toThrow();
    });

    it('T-MP2-5 组头点按走 onToggle(groupId)', () => {
        press(renderGroup(OK_CARD, false), 'prompt-tool-group-head');
        expect(mockOnToggle).toHaveBeenCalledWith('group-tu-1');
    });

    it('T-MP4-4 两格各自全屏：载荷带 leafId、body 为本格正文', () => {
        press(renderGroup(OK_CARD, true), 'prompt-tool-group-use');
        expect(mockNavigate).toHaveBeenCalledWith('PromptTurnDetail', {
            title: 'tool use · read',
            turnId: 'turn-12',
        });
        expect(promptTurnDetailSlot.take()).toEqual({
            title: 'tool use · read',
            body: OK_CARD.inputJson,
            leafId: 'group-tu-1-use',
        });

        press(renderGroup(OK_CARD, true), 'prompt-tool-group-result');
        expect(promptTurnDetailSlot.take()).toEqual({
            title: 'tool result · read',
            body: '文件内容',
            leafId: 'group-tu-1-result',
        });
    });

    it('T-MP2-7 悬挂 use 的 result 格不挂 onPress（假入口）', () => {
        const tree = renderGroup(LOST_CARD, true);
        // 占位格仍渲染（槽位保留），但按下去进不去——onPress 为 undefined。
        // 注意用 props 检查而不是 press()：press 直接调 props.onPress() 会 TypeError。
        expect(
            tree.root.findByProps({testID: 'prompt-tool-group-result'}).props.onPress,
        ).toBeUndefined();
        // 有结果的卡仍可点。
        expect(
            renderGroup(OK_CARD, true).root.findByProps({
                testID: 'prompt-tool-group-result',
            }).props.onPress,
        ).toBeInstanceOf(Function);
    });

    it('T-J1-2 两格无障碍标签都带工具名（多组卡才分得清）、组头带 expanded 态', () => {
        const tree = renderGroup(OK_CARD, true);
        expect(
            tree.root.findByProps({testID: 'prompt-tool-group-use'}).props
                .accessibilityLabel,
        ).toBe('查看工具入参，read');
        expect(
            tree.root.findByProps({testID: 'prompt-tool-group-result'}).props
                .accessibilityLabel,
        ).toBe('查看工具结果，read');
        expect(
            renderGroup(OK_CARD, true).root.findByProps({
                testID: 'prompt-tool-group-head',
            }).props.accessibilityLabel,
        ).toBe('收起工具调用 read');
        expect(
            renderGroup(OK_CARD, true).root.findByProps({
                testID: 'prompt-tool-group-head',
            }).props.accessibilityState,
        ).toEqual({expanded: true});
        expect(
            renderGroup(OK_CARD, false).root.findByProps({
                testID: 'prompt-tool-group-head',
            }).props.accessibilityLabel,
        ).toBe('展开工具调用 read');
        expect(
            renderGroup(OK_CARD, false).root.findByProps({
                testID: 'prompt-tool-group-head',
            }).props.accessibilityState,
        ).toEqual({expanded: false});
    });

    it('T-J2-1 并行徽标取中性 token（对齐 desktop），状态文案取正文色', () => {
        const parallel = flattenStyle(
            renderGroup(LOST_CARD, true).root.findByProps({
                testID: 'prompt-tool-group-parallel',
            }).props.style,
        );
        // mock token：textTertiary=#999、borderLight=#ddd。
        expect(parallel.color).toBe('#999');
        expect(parallel.borderColor).toBe('#ddd');
        expect(parallel.borderStyle).toBe('dashed');

        const statusLabel = flattenStyle(
            renderGroup(OK_CARD, true).root.findByProps({
                testID: 'prompt-tool-group-status-label',
            }).props.style,
        );
        // 状态文案走主题正文色（mock token text=#111），语义色不再染到承载语义的词上。
        expect(statusLabel.color).toBe('#111');
        // 状态点走主题 token（mock token success=#34c759，深浅主题自动跟随）。
        expect(
            flattenStyle(
                renderGroup(OK_CARD, true).root.findByProps({
                    testID: 'prompt-tool-group-dot-ok',
                }).props.style,
            ).backgroundColor,
        ).toBe('#34c759');
    });

    it('T-MP4-5 格子不再出显式 ⤢（用户拍板：点击就好进入全屏）', () => {
        const ok = renderGroup(OK_CARD, true);
        expect(() =>
            ok.root.findByProps({testID: 'prompt-tool-group-use-fullscreen'}),
        ).toThrow();
        expect(() =>
            ok.root.findByProps({testID: 'prompt-tool-group-result-fullscreen'}),
        ).toThrow();
        // 整格点按仍是全屏入口（T-MP4-4 覆盖载荷）。
        expect(
            ok.root.findByProps({testID: 'prompt-tool-group-use'}).props.onPress,
        ).toBeInstanceOf(Function);
    });

    it('T-MP2-8 use 格预览走 PromptPreviewTurns.formatToolUsePreviewJson（保结构截大 key），全屏仍原文', () => {
        const tree = renderGroup(OK_CARD, true);
        // 桩带标记：预览确实经过收缩函数（契约），全屏载荷不受影响（T-MP4-4 原文）。
        expect(
            tree.root.findByProps({testID: 'prompt-tool-group-use-preview'}).props
                .children,
        ).toBe(`shrink:${OK_CARD.inputJson}`);
        // result 格正文不走 JSON 收缩（纯文本预览原样）。
        expect(
            tree.root.findByProps({testID: 'prompt-tool-group-result-preview'}).props
                .children,
        ).toBe('文件内容');
        // 预览行数放宽到 12：收缩后的 JSON 需要足够行数看清结构。
        expect(
            tree.root.findByProps({testID: 'prompt-tool-group-use-preview'}).props
                .numberOfLines,
        ).toBe(24);
        press(tree, 'prompt-tool-group-use');
        expect(promptTurnDetailSlot.take()?.body).toBe(OK_CARD.inputJson);
    });

    it('T-J2-2 智能体配置卡片体系：子卡灰底+左 3px primary 粗条、格子白底浮起', () => {
        const tree = renderGroup(OK_CARD, true);
        // 组卡 blockCard：1px 边 + 左 3px 主色粗条（mock primary=#06c、border=#ccc）；
        // 底色沉一档（「灰→白→灰→白」明度交替的中层，mock bgSecondary=#f4f4f5）。
        const group = flattenStyle(
            tree.root.findByProps({testID: 'prompt-tool-group-card'}).props.style,
        );
        expect(group.borderLeftWidth).toBe(3);
        expect(group.borderLeftColor).toBe('#06c');
        expect(group.backgroundColor).toBe('#f4f4f5');
        expect(group.borderRadius).toBe(10);
        // 格子第三层：白底浮起（mock surface=#fff）+ 细一号左条。
        const cell = flattenStyle(
            tree.root.findByProps({testID: 'prompt-tool-group-use'}).props.style,
        );
        expect(cell.backgroundColor).toBe('#fff');
        expect(cell.borderLeftWidth).toBe(3);
        expect(cell.borderLeftColor).toBe('#06c');
        // 格头小标签 pill：textSecondary（mock=#666）+ 600 字重 + 描边。
        const label = flattenStyle(
            tree.root.findByProps({testID: 'prompt-tool-group-use-label'}).props
                .style,
        );
        expect(label.color).toBe('#666');
        expect(label.fontWeight).toBe('600');
        expect(label.borderWidth).toBe(1);
    });
});

const LEAF_CARD: PromptTextCardData = {
    type: 'text',
    id: 'card-m2-0',
    role: 'assistant',
    body: '第一行正文\n第二行正文\n第三行正文',
};

describe('PromptTurnLeafCard（T-MP2/T-MP4）', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        promptTurnDetailSlot.take();
    });

    it('T-MP2-6 限 6 行预览、无 kind 小标题（用户拍板：轮层徽标已标 role）', () => {
        let tree!: TestRenderer.ReactTestRenderer;
        act(() => {
            tree = TestRenderer.create(
                <PromptTurnLeafCard card={LEAF_CARD} turnId="turn-12" />,
            );
        });
        // 卡片内不再渲染 kind 标签行。
        expect(() =>
            tree.root.findByProps({testID: 'prompt-turn-leaf-kind'}),
        ).toThrow();
        const preview = tree.root.findByProps({
            testID: 'prompt-turn-leaf-preview',
        });
        expect(
            tree.root.findByProps({testID: 'prompt-turn-leaf-card'}).props
                .accessibilityLabel,
        ).toBe(`assistant，${LEAF_CARD.body.slice(0, 20)}`);
        expect(preview.props.numberOfLines).toBe(6);
        // R3：叶子卡预览正文用正常正文色（mock token text=#111），非禁用灰 #666。
        expect(
            flattenStyle(preview.props.style).color,
        ).toBe('#111');
    });

    it('T-MP4-5 整卡点按进全屏：载荷带 leafId', () => {
        let tree!: TestRenderer.ReactTestRenderer;
        act(() => {
            tree = TestRenderer.create(
                <PromptTurnLeafCard card={LEAF_CARD} turnId="turn-12" />,
            );
        });
        press(tree, 'prompt-turn-leaf-card');
        expect(mockNavigate).toHaveBeenCalledWith('PromptTurnDetail', {
            title: 'assistant',
            turnId: 'turn-12',
        });
        expect(promptTurnDetailSlot.take()).toEqual({
            title: 'assistant',
            body: LEAF_CARD.body,
            leafId: 'card-m2-0',
        });
    });
});