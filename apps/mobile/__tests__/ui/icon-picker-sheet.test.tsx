/**
 * ui/sheet/IconPickerSheet：挂载时机、搜索过滤（英文名 / 中文词 / emoji 字符，多关键词 AND）、
 * 网格选择与高亮、自定义入口。
 */
import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {TouchableRipple} from 'react-native-paper';
import {FlatList, Modal, TextInput as RNTextInput} from 'react-native';
import {IconPickerSheet} from '@/ui/sheet/IconPickerSheet';
import {UI_TOKENS, UiHost, treeText} from '../helpers/ui-test-utils';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    // 工厂内算一次：token 引用稳定（模拟 ThemeProvider 的 useMemo 供给），renderItem 的
    // useCallback 依赖 tokens 时引用才不漂移。
    const mockTokens = Tokens.forMode('light');
    return {useTheme: () => ({tokens: mockTokens})};
});

jest.mock('react-native-reanimated', () => {
    const actual = jest.requireActual('react-native-reanimated') as typeof import('react-native-reanimated');
    actual.withTiming = (value, _config, finished) => {
        finished?.(true);
        return value;
    };
    return actual;
});

const items = [
    {char: '📁', name: 'folder', zh: ['文件夹', '目录'], group: '文件与办公'},
    {char: '📋', name: 'clipboard', zh: ['剪贴板', '粘贴板'], group: '文件与办公'},
    {char: '🚀', name: 'rocket', zh: ['火箭', '发射', '启动'], group: '旅行与地点'},
];

function renderSheet(props: Partial<React.ComponentProps<typeof IconPickerSheet>> = {}) {
    const onClose = jest.fn();
    const onSelectEmoji = jest.fn();
    const onSelectCustom = jest.fn();
    let renderer!: TestRenderer.ReactTestRenderer;
    const render = (visible: boolean) => (
        <UiHost>
            <IconPickerSheet
                visible={visible}
                title="选择图标"
                items={items}
                searchPlaceholder="搜索图标"
                customLabel="自定义图标…"
                onSelectEmoji={onSelectEmoji}
                onSelectCustom={onSelectCustom}
                onClose={onClose}
                testID="icon-picker"
                {...props}
            />
        </UiHost>
    );
    act(() => {
        renderer = TestRenderer.create(render(true));
    });
    const update = (visible: boolean) => {
        act(() => {
            renderer.update(render(visible));
        });
    };
    return {renderer, onClose, onSelectEmoji, onSelectCustom, update};
}

/** 网格里的 emoji 格子（带 testID 且可点的那层）。 */
function cells(renderer: TestRenderer.ReactTestRenderer) {
    return renderer.root.findAll(
        node =>
            typeof node.props.testID === 'string' &&
            node.props.testID.startsWith('icon-picker-icon-') &&
            typeof node.props.onPress === 'function',
    );
}

describe('IconPickerSheet', () => {
    it('不可见时不渲染任何东西', () => {
        const {renderer, update} = renderSheet();
        update(false);
        expect(renderer.root.findAllByType(Modal)).toHaveLength(0);
    });

    it('可见时挂在透明 Modal 里，渲染标题、搜索框与自定义入口', () => {
        const {renderer} = renderSheet();
        const modal = renderer.root.findByType(Modal);
        expect(modal.props.transparent).toBe(true);
        expect(modal.props.statusBarTranslucent).toBe(true);
        const text = treeText(renderer.root);
        expect(text).toContain('选择图标');
        expect(text).toContain('自定义图标…');
        expect(text).toContain('📁');
        renderer.root.findByProps({testID: 'icon-picker-search'});
    });

    it('搜索按英文名过滤，清空后恢复全量', () => {
        const {renderer} = renderSheet();
        expect(cells(renderer).length).toBe(items.length);

        act(() => {
            renderer.root.findByType(RNTextInput).props.onChangeText('clip');
        });
        expect(cells(renderer).map(node => node.props.testID)).toEqual(['icon-picker-icon-📋']);

        act(() => {
            renderer.root.findByType(RNTextInput).props.onChangeText('  ');
        });
        expect(cells(renderer).length).toBe(items.length);
    });

    it('搜索输入 emoji 字符本身也直接命中', () => {
        const {renderer} = renderSheet();
        act(() => {
            renderer.root.findByType(RNTextInput).props.onChangeText('🚀');
        });
        expect(cells(renderer).map(node => node.props.testID)).toEqual(['icon-picker-icon-🚀']);
    });

    it('搜索命中中文词：按词包含匹配', () => {
        const {renderer} = renderSheet();
        act(() => {
            renderer.root.findByType(RNTextInput).props.onChangeText('火箭');
        });
        expect(cells(renderer).map(node => node.props.testID)).toEqual(['icon-picker-icon-🚀']);

        act(() => {
            renderer.root.findByType(RNTextInput).props.onChangeText('剪');
        });
        expect(cells(renderer).map(node => node.props.testID)).toEqual(['icon-picker-icon-📋']);
    });

    it('多关键词按 AND 过滤、顺序无关，全不命中时网格清空', () => {
        const {renderer} = renderSheet();
        act(() => {
            renderer.root.findByType(RNTextInput).props.onChangeText('火箭 发射');
        });
        expect(cells(renderer).map(node => node.props.testID)).toEqual(['icon-picker-icon-🚀']);

        act(() => {
            renderer.root.findByType(RNTextInput).props.onChangeText('发射 火箭');
        });
        expect(cells(renderer).map(node => node.props.testID)).toEqual(['icon-picker-icon-🚀']);

        act(() => {
            renderer.root.findByType(RNTextInput).props.onChangeText('火箭 剪贴板');
        });
        expect(cells(renderer)).toHaveLength(0);
    });

    it('中英混输也命中：英文关键词打英文名，中文关键词打中文词', () => {
        const {renderer} = renderSheet();
        act(() => {
            renderer.root.findByType(RNTextInput).props.onChangeText('rocket 火箭');
        });
        expect(cells(renderer).map(node => node.props.testID)).toEqual(['icon-picker-icon-🚀']);
    });

    it('搜索不区分大小写', () => {
        const {renderer} = renderSheet();
        act(() => {
            renderer.root.findByType(RNTextInput).props.onChangeText('CLIP');
        });
        expect(cells(renderer).map(node => node.props.testID)).toEqual(['icon-picker-icon-📋']);
    });

    it('点格子回调对应的 emoji 字符；点自定义入口回调 onSelectCustom', () => {
        const {renderer, onSelectEmoji, onSelectCustom} = renderSheet();
        const target = cells(renderer).find(node => node.props.testID === 'icon-picker-icon-🚀');
        act(() => {
            target?.props.onPress();
        });
        expect(onSelectEmoji).toHaveBeenCalledWith('🚀');
        expect(onSelectCustom).not.toHaveBeenCalled();

        act(() => {
            renderer.root.findByProps({testID: 'icon-picker-custom'}).props.onPress();
        });
        expect(onSelectCustom).toHaveBeenCalledTimes(1);
    });

    it('selected 命中的格子高亮（accessibilityState.selected）', () => {
        const {renderer} = renderSheet({selected: '📋'});
        const active = cells(renderer).filter(node => node.props.accessibilityState?.selected === true);
        expect(active.map(node => node.props.testID)).toEqual(['icon-picker-icon-📋']);
    });

    it('格子的朗读名跟界面语言走：当前中文界面读 zh 第一个词', () => {
        const {renderer} = renderSheet();
        const target = cells(renderer).find(node => node.props.testID === 'icon-picker-icon-📁');
        expect(target?.props.accessibilityLabel).toBe('文件夹');
    });

    it('自定义入口是底部单独一行（可点），返回键走 onClose', () => {
        const {renderer, onClose} = renderSheet();
        const custom = renderer.root.findByProps({testID: 'icon-picker-custom'});
        expect(custom.type).toBe(TouchableRipple);
        act(() => {
            renderer.root.findByType(Modal).props.onRequestClose();
        });
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('格子与自定义入口的颜色取 token：高亮底 primaryContainer', () => {
        const {renderer} = renderSheet({selected: '📋'});
        const active = cells(renderer).find(node => node.props.testID === 'icon-picker-icon-📋');
        expect(active?.props.style).toEqual(
            expect.arrayContaining([expect.objectContaining({backgroundColor: UI_TOKENS.primaryContainer})]),
        );
    });

    it('renderItem 引用稳定：props 不变的重渲染不重建 renderItem', () => {
        const {renderer, update} = renderSheet();
        const before = renderer.root.findByType(FlatList).props.renderItem;
        update(true);
        expect(renderer.root.findByType(FlatList).props.renderItem).toBe(before);
    });
});
