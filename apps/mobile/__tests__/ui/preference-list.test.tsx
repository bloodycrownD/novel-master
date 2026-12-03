/**
 * 列表页与卡片公共件：ListRow（徽标四档、批量勾选框、尾部插槽）、ListStateView 三态、
 * SettingsCard、PreferenceMetricCard、BatchBar 的 hint 与 actions、BottomSheetMenu 的 line、IconButton 的 line。
 * react-native-svg 走 jest.config.js 的全局替身，主题取真实浅色 token。
 */
import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {ActivityIndicator, StyleSheet, Text} from 'react-native';
import {Badge} from '@/ui/badge/Badge';
import {IconButton} from '@/ui/button/IconButton';
import {ListRow} from '@/ui/list-card/ListRow';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {IconTile} from '@/ui/icon-tile/IconTile';
import {BottomSheetMenu} from '@/ui/sheet/BottomSheetMenu';
import {PreferenceMetricCard} from '@/ui/preference-row/PreferenceMetricCard';
import {SettingsCard} from '@/ui/preference-row/SettingsCard';
import {BatchBar} from '@/ui/batch/BatchBar';
import {Button as PaperButton, IconButton as PaperIconButton} from 'react-native-paper';
import {NameTint} from '@/ui/icon-tile/name-tint';
import {Scheme} from '@/ui/theme/scheme';
import {UI_TOKENS, UiHost, treeText} from '../helpers/ui-test-utils';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});
// 只换 insets：paper 的 Provider 还要用这个包的 SafeAreaContext，整个替掉会缺 Consumer。
jest.mock('react-native-safe-area-context', () => ({
    ...jest.requireActual('react-native-safe-area-context'),
    useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
}));
jest.mock('@/i18n/core', () => ({coreT: ({key}: {key: string}) => key}));
// ModalShell 经 AppModal 走 RN 原生 Modal，jest 环境渲染不出内容，换透传 View。
jest.mock('@/ui/dialog/AppModal', () => {
    const mockReact = require('react');
    return {AppModal: ({children, visible}: {children?: React.ReactNode; visible?: boolean}) => (visible ? mockReact.createElement('View', null, children) : null)};
});

type Renderer = TestRenderer.ReactTestRenderer;

function mount(element: React.ReactElement): Renderer {
    let renderer!: Renderer;
    act(() => {
        renderer = TestRenderer.create(<UiHost>{element}</UiHost>);
    });
    return renderer;
}

/** 带 testID 的最内层节点（宿主 View）；同一个 testID 从组件一路传下来，取最后一个。 */
const host = (root: TestRenderer.ReactTestInstance, testID: string) => root.findAll(node => node.props.testID === testID).at(-1)!;
/** 带 testID 的可点外壳（Pressable）：行本体的 style 是函数，勾选框的 style 是数组、靠 onPress 认。 */
const pressable = (root: TestRenderer.ReactTestInstance, testID: string) => root.findAll(node => node.props.testID === testID && typeof node.props.style === 'function')[0] ?? root.findAll(node => node.props.testID === testID && typeof node.props.onPress === 'function')[0];
const styleOf = (node: TestRenderer.ReactTestInstance) => StyleSheet.flatten(node.props.style) ?? {};
const pressedStyle = (node: TestRenderer.ReactTestInstance, pressed: boolean) => StyleSheet.flatten(node.props.style({pressed}));
const textNode = (root: TestRenderer.ReactTestInstance, text: string) => root.findAllByType(Text).find(n => treeText(n) === text)!;
/** 按朗读文案找 ui Button 外壳；禁用态连处理器都不挂这件事要看它里面的 paper Button。 */
const buttonOf = (root: TestRenderer.ReactTestInstance, label: string) => root.find(node => node.props.mode === 'text' && node.props.accessibilityLabel === label);
const paperOf = (button: TestRenderer.ReactTestInstance) => button.findByType(PaperButton);
/** 图标按钮与文字按钮在树里的先后（朗读文案去重后的顺序）。 */
const buttonOrder = (root: TestRenderer.ReactTestInstance) => root.findAll(node => node.props.accessibilityLabel != null && (node.props.mode === 'text' || typeof node.props.icon !== 'undefined' || typeof node.props.line !== 'undefined')).map(node => node.props.accessibilityLabel).filter((label, index, all) => all.indexOf(label) === index);

describe('ListRow', () => {
    const row = (props: Partial<React.ComponentProps<typeof ListRow>> = {}) => <ListRow testID="row" accessibilityLabel="某服务商" title="智普" onPress={jest.fn()} {...props} />;

    it('role、朗读文案、行尺寸与标题样式', () => {
        const renderer = mount(row());
        expect(pressable(renderer.root, 'row').props.role).toBe('button');
        expect(pressable(renderer.root, 'row').props.accessibilityLabel).toBe('某服务商');
        const style = pressedStyle(pressable(renderer.root, 'row'), false);
        expect(style.minHeight).toBe(60);
        expect(style.paddingLeft).toBe(16);
        expect(style.paddingRight).toBe(8);
        expect(style.paddingVertical).toBe(10);
        expect(style.gap).toBe(12);
        const title = textNode(renderer.root, '智普');
        expect(styleOf(title).fontSize).toBe(15);
        expect(styleOf(title).fontWeight).toBe('600');
    });

    it('按压底色是 text 的 3% 浅底；disabled 透明度 0.45 且不挂 onPress', () => {
        const renderer = mount(row());
        expect(pressedStyle(pressable(renderer.root, 'row'), true).backgroundColor).toBe(Scheme.withAlpha(UI_TOKENS.text, 0.03));
        const disabled = mount(row({disabled: true}));
        expect(pressedStyle(pressable(disabled.root, 'row'), false).opacity).toBe(0.45);
        expect(pressable(disabled.root, 'row').props.onPress).toBeUndefined();
    });

    it('不传 line 没有图标块；传 line 渲染单线图标并按名称取色', () => {
        expect(mount(row()).root.findAllByType(IconTile)).toHaveLength(0);
        const renderer = mount(row({line: 'plug', tintByName: '智普'}));
        expect(renderer.root.findByProps({testID: 'line-icon-plug'}).props.stroke).toBe(NameTint.accent(UI_TOKENS.primary, '智普'));
        expect(mount(row({line: 'plug'})).root.findByProps({testID: 'line-icon-plug'}).props.stroke).toBe(UI_TOKENS.primary);
    });

    it('help 两行 textTertiary；没有 help 不渲染小字', () => {
        const renderer = mount(row({help: '已保存 3 个模型'}));
        const help = renderer.root.findAllByType(Text).find(n => treeText(n) === '已保存 3 个模型')!;
        expect(styleOf(help).fontSize).toBe(12);
        expect(styleOf(help).color).toBe(UI_TOKENS.textTertiary);
        expect(help.props.numberOfLines).toBe(2);
    });

    it.each(['primary', 'neutral', 'warning', 'error'] as const)('badgeTone=%s 原样交给 Badge', tone => {
        const renderer = mount(row({badge: '失效', badgeTone: tone}));
        const badge = renderer.root.findByType(Badge);
        expect(badge.props.tone).toBe(tone);
        expect(treeText(badge)).toBe('失效');
    });

    it('值文字 textSecondary；徽标与值文字可同时出现', () => {
        const renderer = mount(row({value: 'glm-5.3', badge: '内置'}));
        expect(styleOf(renderer.root.findAllByType(Text).find(n => treeText(n) === 'glm-5.3')!).color).toBe(UI_TOKENS.textSecondary);
        expect(renderer.root.findAllByType(Badge)).toHaveLength(1);
    });

    it('没有 trailing 时画箭头；有 trailing 时不画', () => {
        expect(mount(row()).root.findByProps({testID: 'line-icon-chevron'})).toBeDefined();
        expect(mount(row({trailing: <Text>尾</Text>})).root.findAllByProps({testID: 'line-icon-chevron'})).toHaveLength(0);
    });

    it('batchMode：图标块换成 18 的勾选框；点它只调 onToggleSelect，不调行的 onPress', () => {
        const onPress = jest.fn();
        const onToggleSelect = jest.fn();
        const renderer = mount(row({line: 'plug', batchMode: true, onToggleSelect, onPress}));
        expect(renderer.root.findAllByType(IconTile)).toHaveLength(0);
        const check = pressable(renderer.root, 'row-check');
        expect(check.props.role).toBe('checkbox');
        expect(check.props.accessibilityState.checked).toBe(false);
        expect(styleOf(check)).toMatchObject({width: 18, height: 18});
        expect(renderer.root.findAllByProps({testID: 'line-icon-check'})).toHaveLength(0);
        act(() => {
            check.props.onPress();
        });
        expect(onToggleSelect).toHaveBeenCalledTimes(1);
        expect(onPress).not.toHaveBeenCalled();
    });

    it('batchMode 选中：底色 primary、内有单线勾', () => {
        const renderer = mount(row({batchMode: true, selected: true, onToggleSelect: jest.fn()}));
        expect(styleOf(pressable(renderer.root, 'row-check')).backgroundColor).toBe(UI_TOKENS.primary);
        expect(renderer.root.findByProps({testID: 'line-icon-check'}).props.stroke).toBe(UI_TOKENS.alwaysWhite);
        expect(pressable(renderer.root, 'row-check').props.accessibilityState.checked).toBe(true);
    });
});

describe('ListStateView', () => {
    it('loading：居中的 ActivityIndicator，不渲染文字与按钮', () => {
        const root = mount(<ListStateView kind="loading" testID="state" />).root;
        const hostNode = host(root, 'state');
        expect(hostNode.findByType(ActivityIndicator)).toBeDefined();
        expect(styleOf(hostNode).marginTop).toBe(32);
        expect(hostNode.findAllByType(Text)).toHaveLength(0);
        expect(root.findAll(n => n.props.testID === 'state-action')).toHaveLength(0);
    });

    it('error：danger 色文字 + 文字按钮，点按钮调 onAction', () => {
        const onAction = jest.fn();
        const root = mount(<ListStateView kind="error" message="读取失败" actionLabel="重试" onAction={onAction} testID="state" />).root;
        expect(styleOf(textNode(root, '读取失败')).color).toBe(UI_TOKENS.danger);
        const action = root.find(node => node.props.testID === 'state-action');
        expect(action.props.mode).toBe('text');
        expect(treeText(action)).toBe('重试');
        act(() => {
            action.props.onPress();
        });
        expect(onAction).toHaveBeenCalledTimes(1);
    });

    it('empty：textSecondary 文字；不传动作就没有按钮', () => {
        const without = mount(<ListStateView kind="empty" message="还没有" testID="state" />).root;
        expect(styleOf(textNode(without, '还没有')).color).toBe(UI_TOKENS.textSecondary);
        expect(without.findAll(n => n.props.testID === 'state-action')).toHaveLength(0);
        const withAction = mount(<ListStateView kind="empty" message="还没有" actionLabel="新建" onAction={jest.fn()} testID="state" />).root;
        expect(withAction.find(node => node.props.testID === 'state-action').props.mode).toBe('text');
    });
});

describe('SettingsCard 与 PreferenceMetricCard', () => {
    it('SettingsCard：标题与说明在卡片外，卡片留 14 边距、圆角 18，不画分隔线', () => {
        const renderer = mount(<SettingsCard title="测试" hint="说明" testID="card"><Text>内容</Text></SettingsCard>);
        expect(treeText(textNode(renderer.root, '测试'))).toBe('测试');
        const card = host(renderer.root, 'card-card');
        expect(styleOf(card)).toMatchObject({borderRadius: 18, padding: 14, backgroundColor: UI_TOKENS.surface});
        expect(card.findAll(node => styleOf(node).height === StyleSheet.hairlineWidth)).toHaveLength(0);
    });

    it('PreferenceMetricCard：指标行优先，tone 决定数值颜色', () => {
        const renderer = mount(<PreferenceMetricCard title="空间" hint="占用" metrics={[{label: '库体积', value: '12 MB'}, {label: '可回收', value: '3 MB', tone: 'warning'}]} />);
        expect(treeText(renderer.root)).toContain('空间');
        expect(styleOf(renderer.root.findAllByType(Text).find(n => treeText(n) === '12 MB')!)).toMatchObject({color: UI_TOKENS.text, fontSize: 22});
        expect(styleOf(renderer.root.findAllByType(Text).find(n => treeText(n) === '3 MB')!)).toMatchObject({color: UI_TOKENS.warning});
        expect(renderer.root.findAllByType(Text).find(n => treeText(n) === '4 MB')).toBeUndefined();
    });

    it('PreferenceMetricCard：没有指标出 message；notice 的两种色调', () => {
        const message = mount(<PreferenceMetricCard title="同步" message="尚未同步" notice="请先配置" noticeTone="warning" />);
        expect(styleOf(message.root.findAllByType(Text).find(n => treeText(n) === '尚未同步')!).color).toBe(UI_TOKENS.textSecondary);
        const notice = message.root.findAllByType(Text).find(n => treeText(n) === '请先配置')!;
        expect(styleOf(notice)).toMatchObject({color: UI_TOKENS.warning, backgroundColor: UI_TOKENS.warningMuted});
        const muted = mount(<PreferenceMetricCard title="同步" notice="已是最新" />).root.findAllByType(Text).find(n => treeText(n) === '已是最新')!;
        expect(styleOf(muted)).toMatchObject({color: UI_TOKENS.textSecondary, backgroundColor: UI_TOKENS.bgSecondary});
    });
});

describe('BatchBar 的 hint 与 actions', () => {
    it('hint 在栏下一行 12 号 textSecondary；actions 是删除之后的文字按钮，没有选中项时禁用', () => {
        const onEnable = jest.fn();
        const renderer = mount(<BatchBar selectedCount={0} onCancel={jest.fn()} onDelete={jest.fn()} hint="勾选要处理的规则" actions={[{label: '启用', onPress: onEnable}, {label: '停用', onPress: jest.fn(), tone: 'danger'}]} />);
        const hint = renderer.root.findAllByType(Text).find(n => treeText(n) === '勾选要处理的规则')!;
        expect(styleOf(hint).fontSize).toBe(12);
        expect(styleOf(hint).color).toBe(UI_TOKENS.textSecondary);
        const enable = buttonOf(renderer.root, '启用');
        expect(enable.props.mode).toBe('text');
        expect(paperOf(enable).props.disabled).toBe(true);
        expect(paperOf(enable).props.onPress).toBeUndefined();
        expect(onEnable).not.toHaveBeenCalled();
    });

    it('有选中项时点 action 调它的 onPress；action 自己的 disabled 仍然生效；文字按钮排在删除之后', () => {
        const onEnable = jest.fn();
        const onDanger = jest.fn();
        const renderer = mount(<BatchBar selectedCount={2} onCancel={jest.fn()} onDelete={jest.fn()} actions={[{label: '启用', onPress: onEnable}, {label: '停用', onPress: onDanger, tone: 'danger', disabled: true}]} />);
        expect(buttonOrder(renderer.root)).toEqual(['ui.common.cancel', 'ui.common.delete', '启用', '停用']);
        act(() => {
            buttonOf(renderer.root, '启用').props.onPress();
        });
        expect(onEnable).toHaveBeenCalledTimes(1);
        expect(paperOf(buttonOf(renderer.root, '停用')).props.disabled).toBe(true);
        expect(paperOf(buttonOf(renderer.root, '停用')).props.onPress).toBeUndefined();
        expect(onDanger).not.toHaveBeenCalled();
    });
});

describe('BottomSheetMenu 的 line', () => {
    it('带 line 的项在标签前渲染无底图标块，danger 项染 danger；不带 line 的项没有', () => {
        let renderer!: Renderer;
        act(() => {
            renderer = TestRenderer.create(
                <UiHost>
                    <BottomSheetMenu visible title="更多" onClose={jest.fn()} onSelect={jest.fn()} items={[{label: '编辑', action: 'edit', line: 'edit'}, {label: '删除', action: 'delete', line: 'trash', danger: true}, {label: '分享', action: 'share'}]} />
                </UiHost>,
            );
        });
        expect(renderer.root.findByProps({testID: 'line-icon-edit'}).props.stroke).toBe(UI_TOKENS.primary);
        expect(renderer.root.findByProps({testID: 'line-icon-trash'}).props.stroke).toBe(UI_TOKENS.danger);
        expect(renderer.root.findAllByType(IconTile)).toHaveLength(2);
        expect(renderer.root.findAllByProps({testID: 'line-icon-share'})).toHaveLength(0);
    });
});

describe('IconButton 的 line', () => {
    it('有 line 时渲染单线图标，颜色跟随 tone，不再是字体图标名', () => {
        const renderer = mount(<IconButton line="plus" tone="primary" onPress={jest.fn()} accessibilityLabel="新建" />);
        const paper = renderer.root.findByType(PaperIconButton);
        expect(typeof paper.props.icon).toBe('function');
        expect(paper.props.iconColor).toBe(UI_TOKENS.primary);
        expect(renderer.root.findByProps({testID: 'line-icon-plus'}).props.stroke).toBe(UI_TOKENS.primary);
        expect(renderer.root.findByProps({testID: 'line-icon-plus'}).props.width).toBe(22);
    });

    it('icon 与 line 都不传：渲染兜底图标 help-circle-outline；传 icon 时仍按字体图标渲染', () => {
        expect(mount(<IconButton onPress={jest.fn()} accessibilityLabel="x" />).root.findByType(PaperIconButton).props.icon).toBe('help-circle-outline');
        expect(mount(<IconButton icon="close" onPress={jest.fn()} accessibilityLabel="x" />).root.findByType(PaperIconButton).props.icon).toBe('close');
    });
});
