/**
 * ToolPolicyPicker（mobile）测试：
 *
 * 迁到「每项一行 ListRow + 行尾 PreferenceSwitch」后不再有底部 sheet 与草稿确认：
 * - 每个内置工具一行，点行或拨开关都立即把新名单交给 onChange
 * - 组标题下的计数小字沿用「已选 / 未选 / 全部工具（N/总数）」文案
 * - T-MO5：选中 mcp → 回读仍选中（mcp 是与其他工具平等的第 12 条）
 * - 禁用态：行与开关都不可点；渲染树里没有旧版的 ☑ / ☐ / ▼ / ✓ 字符，也没有弹层
 */
import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {BUILTIN_TOOL_CATALOG} from '@/lib/logic/agents/agent-tool-catalog';
import {coreT} from '@/lib/utils/i18n/core';
import {UiHost, treeText} from './helpers/ui-test-utils';

jest.mock('react-native-safe-area-context', () => ({...jest.requireActual<Record<string, unknown>>('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: {text: '#111', textSecondary: '#666', textTertiary: '#999', surface: '#fff', surfaceVariant: '#eee', border: '#ccc', borderLight: '#ddd', primary: '#007aff', alwaysWhite: '#fff', radiusFull: 999}})}));

import {ToolPolicyPicker} from '@/components/agents/ToolPolicyPicker';

function renderPicker(props: {selected: string[]; onChange: (s: string[]) => void; disabled?: boolean}) {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(
            <UiHost>
                <ToolPolicyPicker title="白名单工具" selected={props.selected} onChange={props.onChange} disabled={props.disabled} />
            </UiHost>,
        );
    });
    return renderer;
}

/** 各工具行的宿主节点（同一 testID 在组件实例与宿主上各出现一次，只数宿主）。 */
const rows = (root: TestRenderer.ReactTestInstance) => root.findAll(node => typeof node.type === 'string' && typeof node.props.testID === 'string' && node.props.testID.startsWith('tool-policy-row-'));
const rowHost = (root: TestRenderer.ReactTestInstance, name: string) => root.findAll(node => node.props.testID === `tool-policy-row-${name}` && typeof node.props.onPress === 'function')[0];
const switchOf = (root: TestRenderer.ReactTestInstance, name: string) => root.findAll(node => node.props.testID === `tool-policy-switch-${name}` && node.props.role === 'switch')[0];

describe('ToolPolicyPicker (mobile) — 行与开关的勾选往返', () => {
    it('每个内置工具一行：行数等于 BUILTIN_TOOL_CATALOG，行上是工具名与说明，行尾开关 role=switch', () => {
        const renderer = renderPicker({selected: ['read'], onChange: jest.fn()});
        const root = renderer.root;

        expect(rows(root)).toHaveLength(BUILTIN_TOOL_CATALOG.length);
        expect(treeText(rowHost(root, 'read'))).toContain('read');
        expect(treeText(rowHost(root, 'mcp'))).toContain('MCP 服务器提供的工具');
        expect(switchOf(root, 'read').props.accessibilityState.checked).toBe(true);
        expect(switchOf(root, 'write').props.accessibilityState.checked).toBe(false);
    });

    it('组标题下的计数：已选 1 个显示「已选工具（1/12）」', () => {
        const renderer = renderPicker({selected: ['read'], onChange: jest.fn()});
        expect(treeText(renderer.root)).toContain(coreT({key: 'ui.agent.selected_tools_aria', params: {selected: '1', total: String(BUILTIN_TOOL_CATALOG.length)}}));
        expect(treeText(renderer.root)).toContain('已选工具（1/12）');
    });

    it('拨 write 行的开关 → 立即把新名单交给 onChange（开关是 role=switch）', () => {
        const onChange = jest.fn();
        const renderer = renderPicker({selected: ['read'], onChange});
        const writeSwitch = switchOf(renderer.root, 'write');
        expect(writeSwitch.props.role).toBe('switch');

        act(() => {
            writeSwitch.props.onPress();
        });
        expect(onChange).toHaveBeenCalledWith(['read', 'write']);
    });

    it('点行与点开关等价：再点 read 行取消选中', () => {
        const onChange = jest.fn();
        const renderer = renderPicker({selected: ['read'], onChange});

        act(() => {
            rowHost(renderer.root, 'read').props.onPress();
        });
        expect(onChange).toHaveBeenCalledWith([]);
    });

    it('计数边界：未选择显示「未选择工具」，全选显示「全部工具」', () => {
        const empty = renderPicker({selected: [], onChange: jest.fn()});
        expect(treeText(empty.root)).toContain('未选择工具（0/12）');

        const all = BUILTIN_TOOL_CATALOG.map(entry => entry.name);
        const full = renderPicker({selected: all, onChange: jest.fn()});
        expect(treeText(full.root)).toContain('全部工具（12/12）');
        for (const name of all) {
            expect(switchOf(full.root, name).props.accessibilityState.checked).toBe(true);
        }
    });

    it('T-MO5: 工具选择往返——勾选 mcp → 名单含 mcp → 回读仍选中', () => {
        const onChange = jest.fn();
        const first = renderPicker({selected: [], onChange});

        act(() => {
            switchOf(first.root, 'mcp').props.onPress();
        });
        expect(onChange).toHaveBeenCalledWith(['mcp']);

        const second = renderPicker({selected: ['mcp'], onChange: jest.fn()});
        expect(treeText(second.root)).toContain('已选工具（1/12）');
        expect(switchOf(second.root, 'mcp').props.accessibilityState.checked).toBe(true);
        expect(treeText(rowHost(second.root, 'mcp'))).toContain('MCP 服务器提供的工具');
    });

    it('禁用态：行与开关都不挂按压回调，开关的禁用态对无障碍可见', () => {
        const renderer = renderPicker({selected: ['read'], onChange: jest.fn(), disabled: true});

        for (const row of rows(renderer.root)) {
            expect(row.props.onPress).toBeUndefined();
        }
        const readSwitch = switchOf(renderer.root, 'read');
        expect(readSwitch.props.onPress).toBeUndefined();
        expect(readSwitch.props.accessibilityState.disabled).toBe(true);
    });

    it('旧版字符与弹层不再出现：渲染树里没有 ☑ / ☐ / ▼ / ✓，也没有带键盘避让的 ModalShell', () => {
        const renderer = renderPicker({selected: ['read'], onChange: jest.fn()});
        const json = JSON.stringify(renderer.toJSON());

        expect(json).not.toContain('☑');
        expect(json).not.toContain('☐');
        expect(json).not.toContain('▼');
        expect(json).not.toContain('✓');
        expect(renderer.root.findAll(node => node.props?.keyboardAvoid != null)).toHaveLength(0);
    });
});
