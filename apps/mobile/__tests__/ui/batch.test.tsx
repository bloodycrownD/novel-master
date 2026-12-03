/**
 * ui/batch：批量头部的计数、全选切换、删除禁用；复选框的状态与无障碍。
 */
import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Button as PaperButton, Checkbox as PaperCheckbox, IconButton as PaperIconButton} from 'react-native-paper';
import {View} from 'react-native';
import {BatchBar} from '@/ui/batch/BatchBar';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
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

describe('UI_TOKENS', () => {
    it('测试用的 token 互相可区分（配色断言才有牙）', () => {
        const colors = [UI_TOKENS.primary, UI_TOKENS.danger, UI_TOKENS.surfaceVariant, UI_TOKENS.text, UI_TOKENS.textSecondary, UI_TOKENS.textTertiary, UI_TOKENS.primaryContainer];
        expect(new Set(colors).size).toBe(colors.length);
        // 默认淡蓝种子明度偏高，主色上的字按对比度回退成深字，可能正好与 onPrimaryContainer 同值；只要求它们和中性色可区分。
        expect(new Set([UI_TOKENS.onPrimary, UI_TOKENS.onSurfaceVariant]).size).toBe(2);
        expect(new Set([UI_TOKENS.onPrimaryContainer, UI_TOKENS.onSurfaceVariant]).size).toBe(2);
    });
});
