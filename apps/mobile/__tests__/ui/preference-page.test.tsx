/**
 * ui/preference-row：整页容器 SettingsPage 与底部动作栏 SettingsFooter 的布局、插槽与回调。
 * findByProps({testID}) 命中的是组件自身（SettingsPage / ui Button），样式挂在它下面第一个 View 上，
 * 所以统一经 hostOf 取宿主节点再 flatten。
 */
import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {StyleSheet, View} from 'react-native';
import {StyleSheet as UnistylesStyleSheet} from 'react-native-unistyles';
import {Button as PaperButton, IconButton as PaperIconButton} from 'react-native-paper';
import {SettingsFooter} from '@/ui/preference-row/SettingsFooter';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {IconButton} from '@/ui/button/IconButton';
import {UI_TOKENS, UiHost, treeText} from '../helpers/ui-test-utils';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});

let mockInsets = {top: 0, bottom: 0, left: 0, right: 0};
// 只换 insets，其余（SafeAreaProvider 等 paper 要用的）保留真实实现。
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual<typeof import('react-native-safe-area-context')>('react-native-safe-area-context'), useSafeAreaInsets: () => mockInsets}));

function styleOf(node: TestRenderer.ReactTestInstance) {
    const s = node.props.style;
    return StyleSheet.flatten(typeof s === 'function' ? s({pressed: false}) : s) ?? {};
}

function contentStyle(renderer: TestRenderer.ReactTestRenderer) {
    return StyleSheet.flatten(renderer.root.findByProps({testID: 'page-scroll'}).props.contentContainerStyle);
}

function renderPage(element: React.ReactElement) {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(<UiHost>{element}</UiHost>);
    });
    const update = (next: React.ReactElement) => {
        act(() => {
            renderer.update(<UiHost>{next}</UiHost>);
        });
    };
    return {renderer, update};
}

const page = (footer?: React.ReactNode, headerAction?: React.ReactNode) => (
    <SettingsPage testID="page" footer={footer} headerAction={headerAction}>
        <View />
        <View />
    </SettingsPage>
);

describe('SettingsPage', () => {
    it('根节点铺满并取主题底色', () => {
        const {renderer} = renderPage(page());
        const root = styleOf(renderer.root.findByProps({testID: 'page'}).findByType(View));
        expect(root.backgroundColor).toBe(UI_TOKENS.background);
        expect(root.flex).toBe(1);
    });

    it('内容区左右 12；没有 footer 时底部留 96、首组距顶 2', () => {
        const {renderer} = renderPage(page());
        const content = contentStyle(renderer);
        expect(content.paddingHorizontal).toBe(12);
        expect(content.paddingBottom).toBe(96);
        expect(content.paddingTop).toBe(2);
    });

    it('传 footer 时内容区底部留「动作栏实际高度 + 24」（动作栏绝对定位贴底、不在文档流里，不量高度会盖住最后一组）', () => {
        const {renderer} = renderPage(page(<SettingsFooter label="完成" onPress={jest.fn()} />));
        // 布局回调没来之前先按 0 高留 24。
        expect(contentStyle(renderer).paddingBottom).toBe(24);
        const wrap = renderer.root.findAll(n => {
            const s = styleOf(n);
            return s.position === 'absolute' && s.bottom === 0 && s.left === 0 && s.right === 0;
        });
        expect(wrap.length).toBeGreaterThan(0);
        act(() => {
            wrap[0].props.onLayout({nativeEvent: {layout: {height: 78}}});
        });
        expect(contentStyle(renderer).paddingBottom).toBe(102);
    });

    it('底部安全区叠在留白上：无 footer 时进内容留白，有 footer 时进动作栏', () => {
        const plain = renderPage(page());
        expect(contentStyle(plain.renderer).paddingBottom).toBe(96);

        mockInsets = {...mockInsets, bottom: 34};
        plain.update(page());
        expect(contentStyle(plain.renderer).paddingBottom).toBe(130);

        const withFooter = renderPage(page(<SettingsFooter label="完成" onPress={jest.fn()} />));
        const wrap = withFooter.renderer.root.find(n => styleOf(n).position === 'absolute' && styleOf(n).bottom === 0);
        expect(styleOf(wrap).paddingBottom).toBe(34);
        expect(styleOf(wrap).borderTopWidth).toBe(UnistylesStyleSheet.hairlineWidth);
        expect(styleOf(wrap).borderTopColor).toBe(UI_TOKENS.borderLight);
        mockInsets = {...mockInsets, bottom: 0};
    });

    it('分组容器给组间距 22', () => {
        const {renderer} = renderPage(page());
        expect(styleOf(renderer.root.findByProps({testID: 'page-groups'})).gap).toBe(22);
    });

    it('顶部图标按钮插槽：靠右，有时首组距顶 0；不传则不渲染', () => {
        const action = <IconButton icon="plus" tone="primary" onPress={jest.fn()} accessibilityLabel="新建" testID="new" />;
        const {renderer} = renderPage(page(undefined, action));
        expect(styleOf(renderer.root.findByProps({testID: 'page-header-action'})).justifyContent).toBe('flex-end');
        expect(renderer.root.findAllByType(PaperIconButton)).toHaveLength(1);
        expect(contentStyle(renderer).paddingTop).toBe(0);

        const empty = renderPage(page());
        expect(() => empty.renderer.root.findByProps({testID: 'page-header-action'})).toThrow();
        expect(empty.renderer.root.findAllByType(PaperIconButton)).toHaveLength(0);
    });

    it('点击键盘外区域不丢第一次点击；滚动条隐藏', () => {
        const {renderer} = renderPage(page());
        const scroll = renderer.root.findByProps({testID: 'page-scroll'});
        expect(scroll.props.keyboardShouldPersistTaps).toBe('handled');
        expect(scroll.props.showsVerticalScrollIndicator).toBe(false);
    });
});

describe('SettingsFooter', () => {
    function renderFooter(props: React.ComponentProps<typeof SettingsFooter>) {
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <UiHost>
                    <SettingsFooter {...props} />
                </UiHost>,
            );
        });
        return renderer;
    }

    /** paper Button 的 testID 由 ui Button 透传，所以按 testID 找到的是 ui Button，再往下取 paper 那层。 */
    const paperOf = (renderer: TestRenderer.ReactTestRenderer, testID: string) => renderer.root.findByProps({testID}).findByType(PaperButton);

    it('只给 label：一个主按钮，文字正确，外层占满余宽', () => {
        const renderer = renderFooter({label: '完成', onPress: jest.fn(), testID: 'f'});
        expect(renderer.root.findAllByType(PaperButton)).toHaveLength(1);
        const primary = paperOf(renderer, 'f-primary');
        expect(primary.props.testID).toBe('f-primary');
        expect(treeText(primary)).toBe('完成');
        expect(styleOf(primary.parent!.parent!)).toMatchObject({flex: 1});
    });

    it('给 secondary：两个按钮，次要按钮定宽 96 且点它走 onSecondary', () => {
        const onPress = jest.fn();
        const onSecondary = jest.fn();
        const renderer = renderFooter({label: '新建', onPress, secondaryLabel: '取消', onSecondary, testID: 'f'});
        expect(renderer.root.findAllByType(PaperButton)).toHaveLength(2);
        const secondary = paperOf(renderer, 'f-secondary');
        expect(styleOf(secondary.parent!.parent!)).toMatchObject({flexGrow: 0, flexShrink: 0, flexBasis: 96});
        expect(treeText(secondary)).toBe('取消');
        act(() => {
            secondary.props.onPress();
        });
        expect(onSecondary).toHaveBeenCalledTimes(1);
        expect(onPress).not.toHaveBeenCalled();
    });

    it('主按钮点按走 onPress；loading 时主按钮转圈且不可点、次要按钮禁用', () => {
        const onPress = jest.fn();
        const onSecondary = jest.fn();
        const renderer = renderFooter({label: '完成', onPress, secondaryLabel: '取消', onSecondary, loading: true, testID: 'f'});
        const primary = paperOf(renderer, 'f-primary');
        expect(primary.props.loading).toBe(true);
        expect(primary.props.disabled).toBe(true);
        expect(primary.props.onPress).toBeUndefined();
        const secondary = paperOf(renderer, 'f-secondary');
        expect(secondary.props.disabled).toBe(true);
        expect(secondary.props.onPress).toBeUndefined();
        act(() => {
            secondary.props.onPress?.();
        });
        expect(onSecondary).not.toHaveBeenCalled();

        const ready = renderFooter({label: '完成', onPress, testID: 'f'});
        act(() => {
            paperOf(ready, 'f-primary').props.onPress();
        });
        expect(onPress).toHaveBeenCalledTimes(1);
    });

    it('disabled 只禁用主按钮', () => {
        const renderer = renderFooter({label: '完成', onPress: jest.fn(), secondaryLabel: '取消', onSecondary: jest.fn(), disabled: true, testID: 'f'});
        const primary = paperOf(renderer, 'f-primary');
        expect(primary.props.disabled).toBe(true);
        expect(primary.props.onPress).toBeUndefined();
        expect(paperOf(renderer, 'f-secondary').props.disabled).toBe(false);
    });

    it('动作栏布局：gap 10、左右 12、上 10、下 20', () => {
        const renderer = renderFooter({label: '完成', onPress: jest.fn(), testID: 'f'});
        const bar = paperOf(renderer, 'f-primary').parent!.parent!.parent!.parent!;
        expect(styleOf(bar)).toMatchObject({gap: 10, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 20, flexDirection: 'row', alignItems: 'center'});
    });
});

describe('静态约束', () => {
    const sources = ['SettingsPage.tsx', 'SettingsFooter.tsx'].map(name => readFileSync(join(__dirname, '../../src/ui/preference-row', name), 'utf8'));

    it('两个源文件不写颜色字面量', () => {
        for (const source of sources) {
            expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
            expect(source).not.toMatch(/\brgba?\s*\(/);
        }
    });

    it('不依赖业务层、shell、navigation、services 与服务注册表', () => {
        for (const source of sources) {
            expect(source).not.toMatch(/Container\.get/);
            expect(source).not.toMatch(/@\/lib\/(screens|components|hooks|service|manager|repository)\//);
            expect(source).not.toMatch(/@\/shell\//);
            expect(source).not.toMatch(/@\/navigation\//);
            expect(source).not.toMatch(/@\/services\//);
        }
    });
});
