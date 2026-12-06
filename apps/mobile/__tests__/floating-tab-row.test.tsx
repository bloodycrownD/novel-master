/**
 * FloatingTabRow（悬浮页签行的统一组件）单测：
 * 页签走 Tabs 卡片档（options / value / testID 前缀透传）、右侧动作位可选、
 * disabled 整行页签置灰（动作位不受影响）、行容器 testID。
 */
import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});

import {FloatingTabRow} from '@/ui/tabs/FloatingTabRow';
import {Tabs} from '@/ui/tabs/Tabs';

const OPTIONS = [
    {value: 'a', label: '甲'},
    {value: 'b', label: '乙'},
];

/** 动作位替身（React 19 没有 React.Text 这类内置组件；转发 props 以便按 testID 查找）。 */
const ActionStub = (props: Record<string, unknown>) => React.createElement('div', props);

async function renderRow(extra: {action?: React.ReactNode; disabled?: boolean} = {}) {
    const onChange = jest.fn();
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(<FloatingTabRow options={OPTIONS} value="a" onChange={onChange} testIDPrefix="row-tab" testID="row-tabs" {...extra} />);
    });
    return {renderer, onChange};
}

describe('FloatingTabRow', () => {
    it('页签走 Tabs 卡片档：options / value / testID 前缀透传，点未选项回传 onChange', async () => {
        const {renderer, onChange} = await renderRow();

        const tabs = renderer.root.findByType(Tabs);
        expect(tabs.props.options).toBe(OPTIONS);
        expect(tabs.props.value).toBe('a');
        expect(tabs.props.variant).toBe('card');
        expect(tabs.props.testIDPrefix).toBe('row-tab');

        const other = renderer.root.findAll(node => node.props.testID === 'row-tab-b' && typeof node.props.onPress === 'function')[0]!;
        await act(async () => {
            other.props.onPress();
        });
        expect(onChange).toHaveBeenCalledWith('b');
    });

    it('action 渲染在动作位；不传 action 时行里只有页签', async () => {
        const {renderer} = await renderRow({action: <ActionStub testID="row-action" />});
        // 动作位在行容器里（页签行 = 页签 + 动作）。
        expect(renderer.root.findByProps({testID: 'row-action'})).toBeTruthy();

        const bare = await renderRow();
        expect(bare.renderer.root.findByType(Tabs)).toBeTruthy();
        expect(bare.renderer.root.findAll(node => node.props.testID === 'row-action')).toHaveLength(0);
    });

    it('disabled 透传给 Tabs（整行页签置灰不可切）；行容器 testID 落在组件根上', async () => {
        const {renderer} = await renderRow({disabled: true});
        const tabs = renderer.root.findByType(Tabs);
        expect(tabs.props.disabled).toBe(true);
        const disabledItem = renderer.root.findAll(node => node.props.testID === 'row-tab-b' && typeof node.props.onPress === 'function')[0]!;
        expect(disabledItem.props.disabled).toBe(true);

        expect(renderer.root.findByProps({testID: 'row-tabs'})).toBeTruthy();
    });
});
