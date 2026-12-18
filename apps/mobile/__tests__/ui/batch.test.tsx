/**
 * ui/batch：批量头部的计数、全选切换、删除禁用；复选框的状态与无障碍；
 * 通用框架零件 BatchHeader（顶部两态组合件）与 BatchActionCapsule（底部操作胶囊）。
 */
import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Button as PaperButton, Checkbox as PaperCheckbox, IconButton as PaperIconButton} from 'react-native-paper';
import {View} from 'react-native';
import {BatchBar} from '@/ui/batch/BatchBar';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {BatchHeader} from '@/ui/batch/BatchHeader';
import {BatchActionCapsule} from '@/ui/batch/BatchActionCapsule';
import {UI_TOKENS, UiHost, treeText} from '../helpers/ui-test-utils';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});

describe('BatchBar', () => {
    type BarProps = Omit<React.ComponentProps<typeof BatchBar>, 'onCancel' | 'onSelectAll' | 'onDelete'>;

    function setup(props: BarProps) {
        const onCancel = jest.fn();
        const onSelectAll = jest.fn();
        const onDelete = jest.fn();
        let renderer!: TestRenderer.ReactTestRenderer;
        const render = (p: BarProps) => (
            <UiHost>
                <BatchBar onCancel={onCancel} onSelectAll={onSelectAll} onDelete={onDelete} {...p} />
            </UiHost>
        );
        act(() => {
            renderer = TestRenderer.create(render(props));
        });
        const update = (p: BarProps) => {
            act(() => {
                renderer.update(render(p));
            });
        };
        return {renderer, onCancel, onSelectAll, onDelete, update};
    }

    it('显示已选数；点关闭触发 onCancel', () => {
        const {renderer, onCancel} = setup({selectedCount: 2});
        expect(treeText(renderer.root)).toContain('已选 2 项');
        act(() => {
            renderer.root.findAllByType(PaperIconButton)[0].props.onPress();
        });
        expect(onCancel).toHaveBeenCalledTimes(1);
    });

    it('全选按钮随 allSelected 在「全选 / 全不选」间切换并触发 onSelectAll', () => {
        const {renderer, onSelectAll, update} = setup({selectedCount: 1, allSelected: false});
        // 全选是一个图标按钮：单线图标与朗读标签随 allSelected 翻转，按下都走同一个 onSelectAll。
        const findSelectAll = () => renderer.root.findAll(node => node.props.testID === 'batch-select-all' && typeof node.props.onPress === 'function')[0];
        const selectAllIcon = () => [...new Set(findSelectAll().findAll(node => typeof node.props.testID === 'string' && node.props.testID.startsWith('line-icon-')).map(node => node.props.testID))];
        expect(selectAllIcon()).toEqual(['line-icon-checklist']);
        expect(findSelectAll().props.accessibilityLabel).toBe('全选');
        act(() => {
            findSelectAll().props.onPress();
        });
        expect(onSelectAll).toHaveBeenCalledTimes(1);

        update({selectedCount: 3, allSelected: true});
        expect(selectAllIcon()).toEqual(['line-icon-checklist-blank']);
        expect(findSelectAll().props.accessibilityLabel).toBe('全不选');
        expect(treeText(renderer.root)).toContain('已选 3 项');
    });

    it('不传 onSelectAll / onDelete 就不渲染对应按钮', () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <UiHost>
                    <BatchBar selectedCount={0} onCancel={() => {}} />
                </UiHost>,
            );
        });
        expect(renderer.root.findAllByProps({testID: 'batch-select-all'})).toHaveLength(0);
        expect(renderer.root.findAllByType(PaperIconButton)).toHaveLength(1);
    });

    it('没有选中项时删除置灰；有选中项时可点并触发 onDelete，字色取 danger', () => {
        const {renderer, onDelete, update} = setup({selectedCount: 0});
        const findDelete = () => renderer.root.findAllByType(PaperIconButton).find(node => node.props.accessibilityLabel === '删除')!;
        expect(findDelete().props.disabled).toBe(true);
        // 禁用态连处理器都不挂，绕过 disabled 也点不动。
        expect(findDelete().props.onPress).toBeUndefined();
        expect(onDelete).not.toHaveBeenCalled();

        update({selectedCount: 2});
        expect(findDelete().props.disabled).toBe(false);
        expect(findDelete().props.iconColor).toBe(UI_TOKENS.danger);
        expect(findDelete().props.accessibilityLabel).toBe('删除');
        act(() => {
            findDelete().props.onPress();
        });
        expect(onDelete).toHaveBeenCalledTimes(1);
    });
});

describe('BatchCheckbox', () => {
    function renderCheckbox(props: Partial<React.ComponentProps<typeof BatchCheckbox>> = {}) {
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <UiHost>
                    <BatchCheckbox checked accessibilityLabel="选中项目甲" onToggle={() => {}} {...props} />
                </UiHost>,
            );
        });
        return renderer.root;
    }

    function labeledBox(root: TestRenderer.ReactTestInstance) {
        return root.findAllByType(View).find(n => n.props.accessibilityLabel === '选中项目甲')!;
    }

    it('选中：status=checked、勾选色 primary、外层带 checkbox 角色与 checked 状态', () => {
        const root = renderCheckbox();
        const checkbox = root.findByType(PaperCheckbox);
        expect(checkbox.props.status).toBe('checked');
        expect(checkbox.props.color).toBe(UI_TOKENS.primary);
        const box = labeledBox(root).props;
        expect(box.accessibilityLabel).toBe('选中项目甲');
        expect(box.accessibilityRole).toBe('checkbox');
        expect(box.accessibilityState).toEqual({checked: true, disabled: false});
    });

    it('未选中：status=unchecked、未勾选色 primary；点击触发 onToggle', () => {
        const onToggle = jest.fn();
        const root = renderCheckbox({checked: false, onToggle});
        const checkbox = root.findByType(PaperCheckbox);
        expect(checkbox.props.status).toBe('unchecked');
        expect(checkbox.props.uncheckedColor).toBe(UI_TOKENS.primary);
        expect(labeledBox(root).props.accessibilityState.checked).toBe(false);
        act(() => {
            checkbox.props.onPress();
        });
        expect(onToggle).toHaveBeenCalledTimes(1);
    });

    it('禁用时透传 disabled', () => {
        const root = renderCheckbox({disabled: true});
        expect(root.findByType(PaperCheckbox).props.disabled).toBe(true);
        expect(labeledBox(root).props.accessibilityState).toEqual({checked: true, disabled: true});
    });
});

describe('BatchHeader（顶部两态组合件）', () => {
    type HeaderProps = Omit<React.ComponentProps<typeof BatchHeader>, 'onExit' | 'onSelectAll'>;

    function setup(props: HeaderProps) {
        const onExit = jest.fn();
        const onSelectAll = jest.fn();
        let renderer!: TestRenderer.ReactTestRenderer;
        const render = (p: HeaderProps) => (
            <UiHost>
                <BatchHeader onExit={onExit} onSelectAll={onSelectAll} {...p} />
            </UiHost>
        );
        act(() => {
            renderer = TestRenderer.create(render(props));
        });
        const update = (p: HeaderProps) => {
            act(() => {
                renderer.update(render(p));
            });
        };
        return {renderer, onExit, onSelectAll, update};
    }

    it('普通态只渲染 children（右上角常驻按钮组），没有 ✕ / 已选数 / 全选开关', () => {
        const {renderer} = setup({batching: false, selectedCount: 0, allSelected: false, children: <View testID="normal-create" />});
        expect(renderer.root.findAllByProps({testID: 'normal-create'}).length).toBeGreaterThan(0);
        expect(renderer.root.findAllByProps({testID: 'batch-exit'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'batch-select-all'})).toHaveLength(0);
        expect(treeText(renderer.root)).not.toContain('已选');
    });

    it('批量态 = ✕ + 已选数 + 全选开关，children 不渲染；✕ 与开关各自触发回调', () => {
        const {renderer, onExit, onSelectAll} = setup({batching: true, selectedCount: 2, allSelected: false, children: <View testID="normal-create" />});
        expect(renderer.root.findAllByProps({testID: 'normal-create'})).toHaveLength(0);
        expect(treeText(renderer.root)).toContain('已选 2 项');
        const press = (testID: string) => renderer.root.findAllByProps({testID}).find(n => typeof n.props.onPress === 'function')!.props.onPress();
        press('batch-exit');
        press('batch-select-all');
        expect(onExit).toHaveBeenCalledTimes(1);
        expect(onSelectAll).toHaveBeenCalledTimes(1);
    });

    it('全选开关随 allSelected 在线框 / 填实字体图标间切换（非全选为线框）', () => {
        const {renderer, update} = setup({batching: true, selectedCount: 1, allSelected: false});
        const toggleIcon = () => renderer.root.findAllByProps({testID: 'batch-select-all'}).find(n => typeof n.props.icon === 'string')!.props.icon as string;
        // 未全选：线框；已全选：填实。朗读标签同步翻面。
        expect(toggleIcon()).toBe('checkbox-multiple-marked-circle-outline');
        update({batching: true, selectedCount: 3, allSelected: true});
        expect(toggleIcon()).toBe('checkbox-multiple-marked-circle');
    });
});

describe('BatchActionCapsule（底部操作胶囊）', () => {
    const actions = [
        {key: 'delete', label: '删除', line: 'trash' as const, danger: true, onPress: () => undefined},
        {key: 'copy', label: '复制', line: 'copy' as const, onPress: () => undefined},
        {key: 'move', label: '移动', line: 'folder-move' as const, disabled: true, onPress: () => undefined},
    ];

    function setup(items = actions) {
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <UiHost>
                    <BatchActionCapsule actions={items} insetsBottom={0} testIDPrefix="probe" />
                </UiHost>,
            );
        });
        return renderer.root;
    }

    it('每项一颗按钮：图标在上文字在下，testID 为前缀加动作键，外层容器带 -capsule', () => {
        const root = setup();
        expect(root.findAllByProps({testID: 'probe-capsule'}).length).toBeGreaterThan(0);
        expect(root.findByProps({testID: 'probe-delete'}).props.accessibilityLabel).toBe('删除');
        expect(treeText(root)).toContain('删除');
        expect(treeText(root)).toContain('复制');
        expect(treeText(root)).toContain('移动');
        // 单线图标按动作键渲染（图标在上的那颗 LineIcon）。
        expect(root.findAllByProps({testID: 'line-icon-trash'}).length).toBeGreaterThan(0);
        expect(root.findAllByProps({testID: 'line-icon-folder-move'}).length).toBeGreaterThan(0);
    });

    it('没选中（disabled）时置灰且点不动：处理器卸掉、无障碍状态标 disabled', () => {
        const root = setup();
        const disabled = root.findByProps({testID: 'probe-move'});
        expect(disabled.props.accessibilityState.disabled).toBe(true);
        expect(disabled.props.onPress).toBeUndefined();
        const enabled = root.findByProps({testID: 'probe-copy'});
        expect(enabled.props.accessibilityState.disabled).toBe(false);
        expect(typeof enabled.props.onPress).toBe('function');
    });

    it('danger 项图标与文字取主题 danger 色；普通项取文字色', () => {
        const root = setup();
        // LineIcon 把颜色挂在 Svg 的 stroke 上（描边色由根继承）。
        const dangerIcon = root.findAll(node => node.props.testID === 'line-icon-trash' && typeof node.props.stroke === 'string')[0]!;
        expect(dangerIcon.props.stroke).toBe(UI_TOKENS.danger);
        const copyIcon = root.findAll(node => node.props.testID === 'line-icon-copy' && typeof node.props.stroke === 'string')[0]!;
        expect(copyIcon.props.stroke).toBe(UI_TOKENS.text);
    });
});

describe('UI_TOKENS', () => {
    it('测试用的 token 互相可区分（配色断言才有牙）', () => {
        const colors = [UI_TOKENS.primary, UI_TOKENS.danger, UI_TOKENS.surfaceVariant, UI_TOKENS.text, UI_TOKENS.textSecondary, UI_TOKENS.textTertiary, UI_TOKENS.primaryContainer];
        expect(new Set(colors).size).toBe(colors.length);
        // 默认淡蓝种子明度偏高，主色上的字按对比度回退成深字，可能正好与 onPrimaryContainer 同值；只要求它们和中性色可区分。
        expect(new Set([UI_TOKENS.onPrimary, UI_TOKENS.onSurfaceVariant]).size).toBe(2);
        expect(new Set([UI_TOKENS.onPrimaryContainer, UI_TOKENS.onSurfaceVariant]).size).toBe(2);
    });
});
