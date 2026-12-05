/**
 * T-R7 / T-MP5（mobile 侧之二）：轮详情屏经模块级 callback 取数渲染正文。
 *
 * 观测面：FileMarkdownPreview 桩收到的 props——纯预览态壳（无 editor 内容、
 * 无保存按钮）、渲染档位固定 txt（原文纯文本铺开，用户拍板：只保留原文，
 * 无渲染档与切换 tab），path 是
 * `turn-<turnId>` / `turn-<turnId>-leaf-<leafId>` 稳定伪 key。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {PromptTurnDetailScreen} from '@/lib/screens/chat/PromptTurnDetailScreen';
import {promptTurnDetailSlot} from '@/lib/components/prompt/prompt-turn-callback';

const mockSetStackOverride = jest.fn();
const mockPreviewProps: {
    path: string;
    content: string;
    renderKind?: string;
    previewFill?: boolean;
}[] = [];

const mockRouteParams: {title?: string; turnId?: string} = {
    title: '好的，我来看看。',
    turnId: 'turn-12',
};

jest.mock('@react-navigation/native', () => ({
    useRoute: () => ({params: mockRouteParams}),
}));

jest.mock('@/lib/hooks/common/HeaderContext', () => ({
    useStackOverrideSetter: () => mockSetStackOverride,
}));

jest.mock('@/lib/components/vfs/FileMarkdownPreview', () => {
    const mockReact = require('react');
    return {
        FileMarkdownPreview: (props: {
            path: string;
            content: string;
            renderKind?: string;
            previewFill?: boolean;
        }) => {
            mockPreviewProps[0] = props;
            return mockReact.createElement('FileMarkdownPreview', {});
        },
    };
});

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#fff',
            surface: '#fff',
            text: '#111',
            textSecondary: '#666',
            textTertiary: '#999',
            border: '#ccc',
            borderLight: '#ddd',
            primary: '#06c',
        },
    }),
}))

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#fff',
            surface: '#fff',
            text: '#111',
            textSecondary: '#666',
            textTertiary: '#999',
            border: '#ccc',
            borderLight: '#ddd',
            primary: '#06c',
        },
    }),
}));

jest.mock('react-native', () => {
    const mockReact = require('react');
    return {
        Platform: {OS: 'android'},
        // 透传 onPress/testID：segmented 切换用例要真点 tab（T-MP6）。
        Pressable: ({
            children,
            onPress,
            testID,
        }: {
            children?: React.ReactNode;
            onPress?: () => void;
            testID?: string;
        }) => mockReact.createElement('Pressable', {onPress, testID}, children),
        ScrollView: ({children}: {children?: React.ReactNode}) =>
            mockReact.createElement('ScrollView', {}, children),
        StyleSheet: {create: (s: object) => s, hairlineWidth: 1},
        Text: ({children}: {children?: React.ReactNode}) =>
            mockReact.createElement('Text', null, children),
        View: ({children}: {children?: React.ReactNode}) =>
            mockReact.createElement('View', {}, children),
    };
});

const BODY = '[assistant]\n好的，我来看看。\n\n[tool_call]\n{"name":"read"}';

function renderScreen(): TestRenderer.ReactTestRenderer {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(<PromptTurnDetailScreen />);
    });
    return tree;
}

describe('PromptTurnDetailScreen（T-R7 mobile）', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockPreviewProps.length = 0;
        mockRouteParams.title = '好的，我来看看。';
        mockRouteParams.turnId = 'turn-12';
        // 模块级单例复位。
        promptTurnDetailSlot.take();
    });

    it('T-R7-5 经 callback 取数渲染 body（纯预览态 / 固定原文档 / 铺满）', () => {
        promptTurnDetailSlot.set({title: '好的，我来看看。', body: BODY});
        const tree = renderScreen();
        expect(mockPreviewProps[0]).toMatchObject({
            path: 'turn-turn-12',
            content: BODY,
            renderKind: 'txt',
            previewFill: true,
        });
        // 纯预览态：壳内不渲染编辑区，也不渲染保存 toolbar。
        expect(tree.root.findAllByType('FileMarkdownPreview' as never).length).toBe(1);
        expect(tree.root.findAllByType('CodeEditorWebView' as never).length).toBe(0);
        // 用户拍板只保留原文：不再出「渲染/原文」切换 tab。
        expect(() =>
            tree.root.findByProps({testID: 'prompt-turn-detail-tab-txt'}),
        ).toThrow();
        expect(() =>
            tree.root.findByProps({testID: 'prompt-turn-detail-tab-rich'}),
        ).toThrow();
    });

    it('T-MP5 叶子级全屏：path 带 leafId 后缀（稳定伪 key）', () => {
        promptTurnDetailSlot.set({title: 'assistant', body: BODY, leafId: 'card-m2-0'});
        renderScreen();
        expect(mockPreviewProps[0]).toMatchObject({
            path: 'turn-turn-12-leaf-card-m2-0',
            renderKind: 'txt',
        });
    });

    it('T-MP5 轮 id 缺失时回落占位 key（不抛）', () => {
        mockRouteParams.turnId = undefined;
        promptTurnDetailSlot.set({title: 'A', body: BODY});
        renderScreen();
        expect(mockPreviewProps[0]?.path).toBe('turn-unknown');
    });

    it('T-R7-6 挂载即消费（读后即清，不残留给下一次进屏）', () => {
        promptTurnDetailSlot.set({title: 'A', body: BODY});
        renderScreen();
        expect(promptTurnDetailSlot.take()).toBeNull();
    });

    it('T-R7-7 未写入 callback 时静默渲染空正文（不抛）', () => {
        renderScreen();
        expect(mockPreviewProps[0]?.content).toBe('');
    });

    it('T-R7-8 路由短标题走 header override', () => {
        renderScreen();
        expect(mockSetStackOverride).toHaveBeenCalledWith({title: '好的，我来看看。'});
    });
});