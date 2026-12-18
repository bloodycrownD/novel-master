/**
 * ui/preference-row 基座：PreferenceRow 的结构 / 配色 / 按下态 / 禁用，PreferenceGroup 的卡片与分隔线，
 * PreferenceDangerRow 的确认流程。paper 组件经 UiHost（Provider + Portal.Host）渲染，主题取真实浅色 token。
 */
import React from 'react';
import {readFileSync} from 'fs';
import {join} from 'path';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {StyleSheet} from 'react-native';
import {StyleSheet as UnistylesStyleSheet} from 'react-native-unistyles';
import {Icon as PaperIcon, IconButton as PaperIconButton} from 'react-native-paper';
import {AppDialog} from '@/ui/dialog/AppDialog';
import {PreferenceDangerRow} from '@/ui/preference-row/PreferenceDangerRow';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceGroupHeader} from '@/ui/preference-row/PreferenceGroupHeader';
import {PreferenceLinkRow} from '@/ui/preference-row/PreferenceLinkRow';
import {PreferenceRow} from '@/ui/preference-row/PreferenceRow';
import {Button as PaperButton} from 'react-native-paper';
import {Scheme} from '@/ui/theme/scheme';
import {UI_TOKENS, UiHost, treeText} from '../helpers/ui-test-utils';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});

const HEX_LITERAL = /#[0-9a-fA-F]{3,8}\b/;
const FUNC_LITERAL = /\brgba?\s*\(/;
// 2026-12 ui/ 收口：preference-value 迁 lib/logic/preference、usePreferenceSource 迁 lib/hooks/preference，静态约束跟随新家。
const SOURCES = ['lib/logic/preference/preference-value.ts', 'lib/hooks/preference/usePreferenceSource.ts', 'ui/preference-row/usePreferenceCommit.ts', 'ui/preference-row/PreferenceRow.tsx', 'ui/preference-row/PreferenceGroup.tsx', 'ui/preference-row/PreferenceGroupHeader.tsx', 'ui/preference-row/PreferenceLinkRow.tsx', 'ui/preference-row/PreferenceDangerRow.tsx'].map(rel => join(__dirname, `../../src/${rel}`));

function styleOf(node: TestRenderer.ReactTestInstance | {props: {style?: unknown}}): Record<string, any> {
    const s = node.props.style;
    return StyleSheet.flatten((typeof s === 'function' ? s({pressed: false}) : s) as never) ?? {};
}

function renderRow(props: React.ComponentProps<typeof PreferenceRow>) {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(<UiHost>{props.onPress ? <PreferenceRow {...props} /> : <PreferenceRow {...props} onPress={undefined} />}</UiHost>);
    });
    return renderer;
}

// 每个节点都有合成层与宿主层两份（props 相同）：样式断言只看宿主（type 是字符串的节点），才不会数成两倍。
const hosts = (renderer: TestRenderer.ReactTestRenderer, predicate: (node: TestRenderer.ReactTestInstance) => boolean) => renderer.root.findAll(node => typeof node.type === 'string' && predicate(node));
// 行的 testID 从行组件一路传到宿主 View：取最外层的宿主节点。
const rowOf = (renderer: TestRenderer.ReactTestRenderer, testID = 'row') => hosts(renderer, node => node.props.testID === testID).at(-1)!;
// 可点行的函数式 style 只在 Pressable 合成层上。
const pressableOf = (renderer: TestRenderer.ReactTestRenderer, testID = 'row') => renderer.root.findAll(node => node.props.testID === testID && typeof node.props.style === 'function')[0];
const hostOf = (renderer: TestRenderer.ReactTestRenderer, testID: string) => hosts(renderer, node => node.props.testID === testID)[0];
const titleOf = (renderer: TestRenderer.ReactTestRenderer, title: string) => hosts(renderer, node => (node.type as string) === 'Text' && node.children[0] === title)[0];
const textChildren = (renderer: TestRenderer.ReactTestRenderer) => hosts(renderer, node => (node.type as string) === 'Text').map(node => node.children[0]);

describe('PreferenceRow', () => {
    it('完整可点行：role、朗读文案、行尺寸与标题样式', () => {
        const renderer = renderRow({testID: 'row', accessibilityLabel: '模型', title: '模型', onPress: jest.fn()});
        const row = rowOf(renderer);
        expect(row.props.role).toBe('button');
        expect(row.props.accessibilityLabel).toBe('模型');
        const style = styleOf(row);
        expect(style.minHeight).toBe(60);
        expect(style.paddingLeft).toBe(16);
        expect(style.paddingRight).toBe(18);
        expect(style.gap).toBe(12);
        const title = styleOf(titleOf(renderer, '模型')!);
        expect(title.fontSize).toBe(15);
        expect(title.fontWeight).toBe('600');
        expect(title.color).toBe(UI_TOKENS.text);
    });

    it('按下态：行底是 text 的 3% 浅底', () => {
        const renderer = renderRow({testID: 'row', accessibilityLabel: 'x', title: 't', onPress: jest.fn()});
        const style = StyleSheet.flatten(pressableOf(renderer).props.style({pressed: true}));
        expect(style.backgroundColor).toBe(Scheme.withAlpha(UI_TOKENS.text, 0.03));
    });

    it('help：空串不渲染；有值时 12 号、textTertiary、行高 18', () => {
        const empty = renderRow({testID: 'row', accessibilityLabel: 'x', title: 't', help: ''});
        expect(hosts(empty, node => styleOf(node).fontSize === 12)).toHaveLength(0);

        const filled = renderRow({testID: 'row', accessibilityLabel: 'x', title: 't', help: 'x'});
        const helps = hosts(filled, node => styleOf(node).fontSize === 12);
        expect(helps).toHaveLength(1);
        expect(helps[0].children[0]).toBe('x');
        expect(styleOf(helps[0]).color).toBe(UI_TOKENS.textTertiary);
        expect(styleOf(helps[0]).lineHeight).toBe(18);
    });

    it('值文字：默认 textSecondary，valueEmpty 时 textTertiary', () => {
        const normal = renderRow({testID: 'row', accessibilityLabel: 'x', title: 't', value: '智普'});
        expect(styleOf(titleOf(normal, '智普')!).color).toBe(UI_TOKENS.textSecondary);
        const empty = renderRow({testID: 'row', accessibilityLabel: 'x', title: 't', value: '智普', valueEmpty: true});
        expect(styleOf(titleOf(empty, '智普')!).color).toBe(UI_TOKENS.textTertiary);
    });

    it('徽标：默认 primary 容器色对，neutral 取 surfaceVariant 色对', () => {
        const primary = renderRow({testID: 'row', accessibilityLabel: 'x', title: 't', badge: '当前'});
        // Badge 的样式落在它渲染的宿主 Text 上。
        const primaryStyle = styleOf(titleOf(primary, '当前')!);
        expect(primaryStyle.backgroundColor).toBe(UI_TOKENS.primaryContainer);
        expect(primaryStyle.color).toBe(UI_TOKENS.onPrimaryContainer);

        const neutral = renderRow({testID: 'row', accessibilityLabel: 'x', title: 't', badge: '当前', badgeTone: 'neutral'});
        const neutralStyle = styleOf(titleOf(neutral, '当前')!);
        expect(neutralStyle.backgroundColor).toBe(UI_TOKENS.surfaceVariant);
        expect(neutralStyle.color).toBe(UI_TOKENS.onSurfaceVariant);
    });

    it('行尾图标：18 宽的槽里一枚 18 的单线图标，描边 textTertiary；不传是同宽的空白占位（为了各行右对齐），传了内联控件则槽位归控件', () => {
        const withChevron = renderRow({testID: 'row', accessibilityLabel: 'x', title: 't', trailingIcon: 'chevron'});
        const box = hosts(withChevron, node => (node.type as string) === 'View' && styleOf(node).width === 18 && styleOf(node).height === 24)[0];
        const icon = box.findByProps({testID: 'line-icon-chevron'});
        expect(icon.props.stroke).toBe(UI_TOKENS.textTertiary);
        expect(icon.props.width).toBe(18);
        expect(icon.props.height).toBe(18);

        const custom = renderRow({testID: 'row', accessibilityLabel: 'x', title: 't', trailingIcon: 'user'});
        expect(custom.root.findAllByProps({testID: 'line-icon-chevron'})).toHaveLength(0);
        // 图标内部的子节点也带同一个 testID，所以只断言「有」。
        expect(custom.root.findAllByProps({testID: 'line-icon-user'}).length).toBeGreaterThan(0);

        // 不传：占位盒子还在（宽度不变），但里面没有图标。
        const without = renderRow({testID: 'row', accessibilityLabel: 'x', title: 't'});
        expect(hosts(without, node => (node.type as string) === 'View' && styleOf(node).width === 18 && styleOf(node).height === 24)).toHaveLength(1);
        expect(without.root.findAllByType(PaperIcon)).toHaveLength(0);
    });

    it('不传 onPress 是 View，传了是 role=button 的 Pressable', () => {
        const staticRow = rowOf(renderRow({testID: 'row', accessibilityLabel: 'x', title: 't'}));
        expect(staticRow.props.onPress).toBeUndefined();
        expect(staticRow.props.role).toBeUndefined();
        expect(staticRow.type).toBe('View');

        const pressable = rowOf(renderRow({testID: 'row', accessibilityLabel: 'x', title: 't', onPress: jest.fn()}));
        expect(pressable.props.role).toBe('button');
    });

    it('danger：标题与图标块染 danger', () => {
        const renderer = renderRow({testID: 'row', accessibilityLabel: 'x', title: 't', icon: 'trash', danger: true});
        expect(styleOf(titleOf(renderer, 't')!).color).toBe(UI_TOKENS.danger);
        expect(renderer.root.findByProps({testID: 'line-icon-trash'}).props.stroke).toBe(UI_TOKENS.danger);
        expect(renderer.root.findAllByType(PaperIconButton)).toHaveLength(0);
    });

    it('disabled：整行透明度 0.45，onPress 不挂', () => {
        const onPress = jest.fn();
        const row = rowOf(renderRow({testID: 'row', accessibilityLabel: 'x', title: 't', onPress, disabled: true}));
        expect(styleOf(row).opacity).toBe(0.45);
        expect(row.props.onPress).toBeUndefined();
    });

    it('不传 icon 时没有图标块', () => {
        const renderer = renderRow({testID: 'row', accessibilityLabel: 'x', title: 't'});
        expect(renderer.root.findAllByType(PaperIconButton)).toHaveLength(0);
    });
});

describe('PreferenceGroup', () => {
    const rows = (count: number, icon?: React.ComponentProps<typeof PreferenceLinkRow>['icon']) => Array.from({length: count}, (_, index) => <PreferenceLinkRow key={index} testID={`r${index}`} accessibilityLabel={`行${index}`} title={`行${index}`} icon={icon} onPress={jest.fn()} />);

    // exp/unistyles：分隔线的 hairlineWidth 来自样式表（替身常量 1；与 RN 的 0.5 同义细线）。
    const dividersOf = (renderer: TestRenderer.ReactTestRenderer) => hosts(renderer, node => styleOf(node).height === UnistylesStyleSheet.hairlineWidth && styleOf(node).marginLeft === 16);

    it('卡片：组间距、标题样式、圆角与投影', () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <UiHost>
                    <PreferenceGroup testID="g" title="对话">
                        {rows(2)}
                    </PreferenceGroup>
                </UiHost>,
            );
        });
        expect(styleOf(hostOf(renderer, 'g')).gap).toBe(10);
        const card = styleOf(hostOf(renderer, 'g-card'));
        expect(card.borderRadius).toBe(18);
        expect(card.overflow).toBe('hidden');
        expect(card.backgroundColor).toBe(UI_TOKENS.surface);
        expect(card.shadowOpacity).toBe(0.08);
        const title = styleOf(titleOf(renderer, '对话')!);
        expect(title.fontSize).toBe(12);
        expect(title.fontWeight).toBe('600');
        expect(title.paddingHorizontal).toBe(6);
        expect(title.color).toBe(UI_TOKENS.textSecondary);
    });

    it('hint：标题下渲染 12 号、textTertiary 的组说明；空串不渲染', () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <UiHost>
                    <PreferenceGroup testID="g" title="压缩" hint="改动即保存">
                        {rows(1)}
                    </PreferenceGroup>
                </UiHost>,
            );
        });
        const hint = styleOf(titleOf(renderer, '改动即保存')!);
        expect(hint.fontSize).toBe(12);
        expect(hint.lineHeight).toBe(18);
        expect(hint.color).toBe(UI_TOKENS.textTertiary);

        act(() => {
            renderer = TestRenderer.create(
                <UiHost>
                    <PreferenceGroup testID="g" title="压缩" hint="">
                        {rows(1)}
                    </PreferenceGroup>
                </UiHost>,
            );
        });
        expect(textChildren(renderer)).not.toContain('改动即保存');
    });

    it('分隔线：两行 1 条、三行 2 条，取 borderLight', () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <UiHost>
                    <PreferenceGroup>{rows(2)}</PreferenceGroup>
                </UiHost>,
            );
        });
        let dividers = dividersOf(renderer);
        expect(dividers).toHaveLength(1);
        expect(styleOf(dividers[0]).backgroundColor).toBe(UI_TOKENS.borderLight);

        act(() => {
            renderer = TestRenderer.create(
                <UiHost>
                    <PreferenceGroup>{rows(3)}</PreferenceGroup>
                </UiHost>,
            );
        });
        dividers = dividersOf(renderer);
        expect(dividers).toHaveLength(2);
    });

    it('children 里夹 null / false：分隔线数 = 有效子行数 − 1', () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <UiHost>
                    <PreferenceGroup>
                        {null}
                        <PreferenceRow testID="ro" accessibilityLabel="版本" title="版本" value="1.0" />
                        {false}
                        <PreferenceLinkRow testID="r1" accessibilityLabel="行1" title="行1" onPress={jest.fn()} />
                    </PreferenceGroup>
                </UiHost>,
            );
        });
        expect(dividersOf(renderer)).toHaveLength(1);
        expect(textChildren(renderer)).toContain('1.0');
    });

    it('不传 title 与 testID：不渲染标题，卡片没有 testID', () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <UiHost>
                    <PreferenceGroup>{rows(1)}</PreferenceGroup>
                </UiHost>,
            );
        });
        // 行尾箭头的 paper Icon 内部也渲染一段 Text（图标名），所以只断言第一段文字。
        expect(textChildren(renderer)[0]).toBe('行0');
        expect(renderer.root.findAllByProps({testID: 'undefined-card'})).toHaveLength(0);
    });
});

describe('PreferenceGroupHeader', () => {
    const renderHeader = (props: {title: string; status?: string; statusTone?: 'tertiary' | 'primary' | 'success'; testID?: string}) => {
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <UiHost>
                    <PreferenceGroupHeader {...props} />
                </UiHost>,
            );
        });
        return renderer;
    };

    it('组名 15 号 600、状态小字 12 号；tertiary 档取 textTertiary', () => {
        const renderer = renderHeader({title: '生成参数', status: '协议默认', statusTone: 'tertiary', testID: 'h'});
        const title = styleOf(titleOf(renderer, '生成参数')!);
        expect(title.fontSize).toBe(15);
        expect(title.fontWeight).toBe('600');
        expect(title.color).toBe(UI_TOKENS.text);
        const status = styleOf(titleOf(renderer, '协议默认')!);
        expect(status.fontSize).toBe(12);
        expect(status.color).toBe(UI_TOKENS.textTertiary);
        expect(hostOf(renderer, 'h')).toBeDefined();
    });

    it('状态色三档：primary 取主色、success 取绿、不传 status 只渲染组名', () => {
        let renderer = renderHeader({title: '生成参数', status: '已自定义', statusTone: 'primary'});
        expect(styleOf(titleOf(renderer, '已自定义')!).color).toBe(UI_TOKENS.primary);
        renderer = renderHeader({title: '认证', status: '已连接', statusTone: 'success'});
        expect(styleOf(titleOf(renderer, '已连接')!).color).toBe(UI_TOKENS.success);
        renderer = renderHeader({title: '模型'});
        expect(textChildren(renderer)).toEqual(['模型']);
    });
});

describe('PreferenceDangerRow', () => {
    const setup = (props: Partial<React.ComponentProps<typeof PreferenceDangerRow>> = {}) => {
        const onPress = jest.fn();
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <UiHost>
                    <PreferenceDangerRow testID="danger" accessibilityLabel="删除" icon="trash" title="删除会话" onPress={onPress} {...props} />
                </UiHost>,
            );
        });
        return {renderer, onPress};
    };

    const findButton = (renderer: TestRenderer.ReactTestRenderer, label: string) => renderer.root.findAllByType(PaperButton).find(node => treeText(node) === label);

    it('无 confirm：点行直接调 onPress；标题与图标染 danger', () => {
        const {renderer, onPress} = setup();
        expect(renderer.root.findByProps({testID: 'line-icon-trash'}).props.stroke).toBe(UI_TOKENS.danger);
        expect(styleOf(titleOf(renderer, '删除会话')!).color).toBe(UI_TOKENS.danger);
        act(() => {
            pressableOf(renderer, 'danger').props.onPress();
        });
        expect(onPress).toHaveBeenCalledTimes(1);
        expect(renderer.root.findAllByType(AppDialog)).toHaveLength(0);
    });

    it('有 confirm：点行不执行，确认后执行一次并关闭', () => {
        const {renderer, onPress} = setup({confirm: {title: '删除会话？', message: '不可恢复'}});
        act(() => {
            pressableOf(renderer, 'danger').props.onPress();
        });
        expect(onPress).not.toHaveBeenCalled();
        expect(renderer.root.findAll(node => node.props.testID === 'danger-confirm' && node.type === AppDialog)).toHaveLength(1);
        expect(treeText(renderer.root)).toContain('不可恢复');

        act(() => {
            findButton(renderer, '确定')?.props.onPress();
        });
        expect(onPress).toHaveBeenCalledTimes(1);
        // ConfirmDialog 收起后自己返回 null（合成节点还在、props 仍带 testID），所以看的是宿主层与 Dialog 都没了。
        expect(hosts(renderer, node => node.props.testID === 'danger-confirm')).toHaveLength(0);
        expect(renderer.root.findAllByType(AppDialog)).toHaveLength(0);
    });

    it('有 confirm：点取消不执行，确认框消失；disabled 时行不可点', () => {
        const {renderer, onPress} = setup({confirm: {}});
        act(() => {
            pressableOf(renderer, 'danger').props.onPress();
        });
        expect(treeText(renderer.root)).toContain('删除会话');
        act(() => {
            findButton(renderer, '取消')?.props.onPress();
        });
        expect(onPress).not.toHaveBeenCalled();
        expect(renderer.root.findAllByType(AppDialog)).toHaveLength(0);

        const disabled = setup({disabled: true});
        expect(rowOf(disabled.renderer, 'danger').props.onPress).toBeUndefined();
        expect(styleOf(rowOf(disabled.renderer, 'danger')).opacity).toBe(0.45);
    });
});

describe('preference-row 源码约束', () => {
    it.each(SOURCES)('%s 不含颜色字面量、不碰业务层', path => {
        const source = readFileSync(path, 'utf8');
        expect(source).not.toMatch(HEX_LITERAL);
        expect(source).not.toMatch(FUNC_LITERAL);
        expect(source).not.toMatch(/@\/lib\/(screens|components|hooks|service|manager|repository)\//);
        expect(source).not.toMatch(/Container\.get/);
        expect(source).not.toMatch(/@\/i18n\/settings/);
    });
});
