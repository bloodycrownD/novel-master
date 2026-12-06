/**
 * ui/dialog/OptionPickerDialog：统一选项选择弹窗的分流契约（PreferencePickerRow 与
 * 新建技能弹窗共用这一份）——选项少（≤6、不带说明、不搜索）走居中的 ChoiceDialog
 * （当前项打勾）；选项多、带说明或要搜索走底部 PickerListModal（当前项徽标）。
 * 两个子弹窗 mock 捕获 props 断言；「选中不自动关弹窗」由调用方做，这里只锁回调透传。
 */
import React from 'react';
import {View} from 'react-native';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act, type ReactTestRenderer} from 'react-test-renderer';

const TOKENS = {primary: '#007aff', text: '#111', textTertiary: '#999', primaryContainer: '#dde8ff', onPrimaryContainer: '#123', danger: '#f00'};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));

const choiceProps: Array<Record<string, unknown>> = [];
jest.mock('@/ui/dialog/ChoiceDialog', () => ({
    ChoiceDialog: (props: Record<string, unknown>) => {
        choiceProps.push(props);
        return null;
    },
}));
const listProps: Array<Record<string, unknown>> = [];
jest.mock('@/ui/dialog/PickerListModal', () => ({
    PickerListModal: (props: Record<string, unknown>) => {
        listProps.push(props);
        return null;
    },
}));

import {OptionPickerDialog} from '@/ui/dialog/OptionPickerDialog';

const items = (count: number) => Array.from({length: count}, (_, index) => ({value: `v${index}`, label: `选项${index}`}));

/** 每个用例独立的宿主 props（onPick / onDismiss 不串用例）。 */
function makeProps() {
    return {visible: true, title: '选择', testID: 'picker', selected: 'v1', onPick: jest.fn(), onDismiss: jest.fn()};
}

async function renderPicker(props: React.ComponentProps<typeof OptionPickerDialog>) {
    await act(async () => {
        TestRenderer.create(<OptionPickerDialog {...props} />);
        await Promise.resolve();
    });
}

beforeEach(() => {
    choiceProps.length = 0;
    listProps.length = 0;
});

describe('OptionPickerDialog 分流（短列表居中 / 长列表底部）', () => {
    it('≤6 项且不带说明：走居中 ChoiceDialog，当前项打勾、选项 testID 带值', async () => {
        const host = makeProps();
        await renderPicker({...host, items: items(3)});

        expect(listProps).toHaveLength(0);
        expect(choiceProps).toHaveLength(1);
        const choice = choiceProps[0]!;
        expect(choice.title).toBe('选择');
        expect(choice.testID).toBe('picker-options');
        const mapped = choice.items as Array<{label: string; testID?: string; selected: boolean; onPress: () => void}>;
        expect(mapped.map(item => item.testID)).toEqual(['picker-option-v0', 'picker-option-v1', 'picker-option-v2']);
        expect(mapped.filter(item => item.selected).map(item => item.testID)).toEqual(['picker-option-v1']);
        // 点项 → onPick 收到整项（关弹窗由调用方在 onPick 里做）。
        mapped[2]!.onPress();
        expect(host.onPick).toHaveBeenCalledWith({value: 'v2', label: '选项2'});
        expect(host.onDismiss).not.toHaveBeenCalled();
    });

    it('超过 6 项走底部 PickerListModal；要搜索的短列表也走列表', async () => {
        await renderPicker({...makeProps(), items: items(7)});
        expect(choiceProps).toHaveLength(0);
        expect(listProps).toHaveLength(1);

        await renderPicker({...makeProps(), items: items(2), searchable: true, searchPlaceholder: '搜索'});
        expect(choiceProps).toHaveLength(0);
        expect(listProps).toHaveLength(2);
        expect(listProps[1]!.searchable).toBe(true);
    });

    it('带说明的选项走底部列表（居中弹窗放不下说明行）', async () => {
        const withHelp = [{value: 'a', label: '甲', help: '说明文字'}, {value: 'b', label: '乙', help: '另一段'}];
        await renderPicker({...makeProps(), items: withHelp});

        expect(choiceProps).toHaveLength(0);
        expect(listProps).toHaveLength(1);
    });

    it('列表分支：load 透传 items 成行数据、行渲染带图标位/说明/当前徽标、onPick 直通', async () => {
        const host = makeProps();
        const withHelp = [{value: 'a', label: '甲', help: '说明文字', icon: 'doc' as const}, {value: 'b', label: '乙'}];
        await renderPicker({...host, items: withHelp, emptyText: '没有选项'});
        const list = listProps[0]!;

        const load = list.load as () => Promise<{ok: boolean; value?: {rows: unknown[]}}>;
        const loaded = await load();
        expect(loaded.ok).toBe(true);
        expect(loaded.ok ? loaded.value!.rows : undefined).toEqual(withHelp);

        // 行渲染：当前项（isSelected=true）出「当前」徽标；两行都带 label 文案。
        // （renderRow 返回 fragment，包一层组件、act 里挂载——act 环境外挂的树会被立刻卸载。）
        const renderRow = list.renderRow as (item: (typeof withHelp)[number], selected: boolean) => React.ReactElement;
        const RowHost = () => <View>{renderRow(withHelp[0]!, true)}</View>;
        let selectedRow!: ReactTestRenderer;
        await act(async () => {
            selectedRow = TestRenderer.create(<RowHost />);
            await Promise.resolve();
        });
        const texts = selectedRow.root.findAll(node => typeof node.props.children === 'string').map(node => node.props.children as string);
        expect(texts).toContain('甲');
        expect(texts).toContain('当前');
        expect(texts).toContain('说明文字');

        const pick = list.onPick as (item: unknown) => void;
        pick(withHelp[1]!);
        expect(host.onPick).toHaveBeenCalledWith(withHelp[1]);
    });
});
