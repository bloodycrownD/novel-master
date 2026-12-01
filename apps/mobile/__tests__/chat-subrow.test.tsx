/**
 * T-U1（Step 11 的 ChatSubrow 部分）：顶栏 subrow 的标签与新建按钮——
 * 批量态下新建按钮 disabled、无项目时 disabled、testID 按 spec 命名。
 */
import {afterEach, describe, expect, it, jest} from '@jest/globals';
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {ChatSubrow} from '@/features/chat/components/ChatSubrow';
import type {ThemeTokens} from '@/ui/theme/tokens';

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: (jest.requireActual('@/ui/theme/tokens') as {lightTheme: ThemeTokens}).lightTheme,
    }),
}));

const mounted: TestRenderer.ReactTestRenderer[] = [];

afterEach(async () => {
    await act(async () => {
        for (const renderer of mounted.splice(0)) {
            renderer.unmount();
        }
    });
});

function renderSubrow(overrides: {batchActive?: boolean; hasProject?: boolean; selectedCount?: number} = {}) {
    const onChange = jest.fn();
    const onCreateSession = jest.fn();
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(
            <ChatSubrow
                value="sessions"
                onChange={onChange}
                batchActive={overrides.batchActive ?? false}
                hasProject={overrides.hasProject ?? true}
                onCreateSession={onCreateSession}
                selectedCount={overrides.selectedCount ?? 0}
                allSelected={false}
                onEnterBatch={() => undefined}
                onExitBatch={() => undefined}
                onSelectAll={() => undefined}
                onBatchDeleteRequest={() => undefined}
            />,
        );
    });
    mounted.push(renderer);
    return {renderer, onChange, onCreateSession};
}

describe('ChatSubrow（T-U1）', () => {
    it('批量态：标签收起、左侧 ❌ 退出、右侧删除（没选中时置灰且不挂回调）+ 全选开关', () => {
        const {renderer} = renderSubrow({batchActive: true, selectedCount: 0});
        expect(renderer.root.findAllByProps({testID: 'chat-new-session'})).toHaveLength(0);
        // paper 层实例 disabled=true 且 onPress 被卸掉——缺哪一条本断言都会红。
        const deletes = renderer.root.findAllByProps({testID: 'batch-delete'});
        expect(deletes.length).toBeGreaterThan(1);
        expect(deletes.some(instance => instance.props.disabled === true && instance.props.onPress === undefined)).toBe(true);
        expect(renderer.root.findAllByProps({testID: 'batch-select-all'}).length).toBeGreaterThan(0);
        expect(renderer.root.findAllByProps({testID: 'batch-exit'}).length).toBeGreaterThan(0);
        expect(renderer.root.findAllByProps({testID: 'chat-manage-sessions'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-tabs-sessions'})).toHaveLength(0);
    });

    it('非批量态：没有全选 / 删除 / ❌，多选开关在', () => {
        const {renderer} = renderSubrow();
        expect(renderer.root.findAllByProps({testID: 'batch-select-all'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'batch-delete'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'batch-exit'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-manage-sessions'}).length).toBeGreaterThan(0);
    });

    it('无项目时新建按钮 disabled', () => {
        const {renderer} = renderSubrow({hasProject: false});
        const instances = renderer.root.findAllByProps({testID: 'chat-new-session'});
        expect(instances[0]!.props.disabled).toBe(true);
        expect(instances.some(instance => instance.props.disabled === true && instance.props.onPress === undefined)).toBe(true);
    });

    it('正常态新建可点，testID 与 accessibilityLabel 齐备', () => {
        const {renderer, onCreateSession} = renderSubrow();
        const button = renderer.root.findByProps({testID: 'chat-new-session'});
        expect(button.props.disabled).toBe(false);
        expect(button.props.accessibilityLabel).toBeTruthy();
        button.props.onPress();
        expect(onCreateSession).toHaveBeenCalledTimes(1);
    });

    it('标签按 testID 约定渲染并触发 onChange', () => {
        const {renderer, onChange} = renderSubrow();
        expect(renderer.root.findAllByProps({testID: 'chat-tabs-sessions'}).length).toBeGreaterThan(0);
        const workspaceTab = renderer.root.findByProps({testID: 'chat-tabs-workspace'});
        workspaceTab.props.onPress();
        expect(onChange).toHaveBeenCalledWith('projects');
    });
});
