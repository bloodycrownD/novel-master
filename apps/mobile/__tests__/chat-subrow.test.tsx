/**
 * T-U1（Step 11 的 ChatSubrow 部分）：顶栏 subrow 的标签与新建按钮——
 * 普通态右上角只剩新建一颗（会话 = 新建会话、项目工作区 = 新建文件/目录）、
 * 无项目时新建 disabled、testID 按 spec 命名。
 * T-M6（Step 11）：项目工作区标签渲染新建（不再有顶部「更多」与多选入口）。
 * 多选态：两路多选（会话 / 工作区文件）都走 BatchMode，顶栏行元素由 top 插槽经宿主
 * BatchTopRelay 转交成 batchTop（宿主只转交当前可见的那一路）；本组件只负责在批量态
 * 渲染它并禁用标签开关。
 * ✕ / 全选开关自身的行为在 BatchHeader（ui/batch.test）与 BatchMode
 * （project-drawer.test 经真实 BatchMode 驱动）覆盖。
 */
import {afterEach, describe, expect, it, jest} from '@jest/globals';
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {ChatSubrow} from '@/lib/components/chat/ChatSubrow';
import {BatchHeader} from '@/ui/batch/BatchHeader';
import type {ThemeTokens} from '@/ui/theme/tokens';

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
}));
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

type SubrowOverrides = {
    batchActive?: boolean;
    hasProject?: boolean;
    batchTop?: React.ReactNode;
    value?: 'sessions' | 'projects';
    fileToolbar?: Partial<{hasBrowser: boolean; onCreateEntry: () => void}>;
};

function subrowElement(overrides: SubrowOverrides = {}) {
    const fileToolbar = {
        hasBrowser: true,
        createMenu: {visible: false, open: jest.fn(), onClose: jest.fn(), items: []},
        ...overrides.fileToolbar,
    };
    return (
        <ChatSubrow
            value={overrides.value ?? 'sessions'}
            onChange={jest.fn()}
            batchActive={overrides.batchActive ?? false}
            hasProject={overrides.hasProject ?? true}
            onCreateSession={jest.fn()}
            batchTop={overrides.batchTop}
            fileToolbar={fileToolbar}
        />
    );
}

function renderSubrow(overrides: SubrowOverrides = {}) {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(subrowElement(overrides));
    });
    mounted.push(renderer);
    return renderer;
}

/** 批量顶栏行元素（BatchMode top 插槽产物的同款形状），前缀区分两路多选，回调由测试认领。 */
function batchTopRow(prefix: string, count: number, allSelected: boolean, callbacks: {onExit: () => void; onSelectAll: () => void}) {
    return (
        <BatchHeader
            batching
            selectedCount={count}
            allSelected={allSelected}
            onExit={callbacks.onExit}
            onSelectAll={callbacks.onSelectAll}
            exitTestID={`${prefix}-exit`}
            countTestID={`${prefix}-count`}
            selectAllTestID={`${prefix}-select-all`}
        />
    );
}

/** testID 透传多层（组件实例节点不带 onPress），按「onPress 是函数」的节点按下。 */
function pressByTestId(renderer: TestRenderer.ReactTestRenderer, testID: string): void {
    const node = renderer.root.findAllByProps({testID}).find(n => typeof n.props.onPress === 'function');
    if (node == null) {
        throw new Error(`no pressable node for ${testID}`);
    }
    node.props.onPress();
}

describe('ChatSubrow（T-U1）', () => {
    it('会话批量态：渲染转交的 batchTop（✕ + 已选数 + 全选开关在其中），没有新建；标签变淡禁用不消失', () => {
        const renderer = renderSubrow({batchActive: true, batchTop: batchTopRow('chat-session-batch', 1, false, {onExit: jest.fn(), onSelectAll: jest.fn()})});
        expect(renderer.root.findAllByProps({testID: 'chat-new-session'})).toHaveLength(0);
        // 全选开关与退出都在 batchTop 元素里（批量操作在底部胶囊，头部没有删除按钮）。
        expect(renderer.root.findAllByProps({testID: 'chat-session-batch-select-all'}).length).toBeGreaterThan(0);
        expect(renderer.root.findAllByProps({testID: 'chat-session-batch-exit'}).length).toBeGreaterThan(0);
        expect(renderer.root.findAllByProps({testID: 'chat-session-batch-count'}).length).toBeGreaterThan(0);
        // 标签开关常驻但禁用：不能再切标签。
        const tab = renderer.root.findAllByProps({testID: 'chat-tabs-sessions'}).find(instance => instance.props.accessibilityState != null)!;
        expect(tab.props.accessibilityState.disabled).toBe(true);
    });

    it('batchTop 元素的 ✕ / 全选开关各自触发自己的回调；重渲染换元素时开关换填实图标', () => {
        const onExit = jest.fn();
        const onSelectAll = jest.fn();
        const renderer = renderSubrow({batchActive: true, batchTop: batchTopRow('chat-session-batch', 1, false, {onExit, onSelectAll})});
        pressByTestId(renderer, 'chat-session-batch-select-all');
        pressByTestId(renderer, 'chat-session-batch-exit');
        expect(onSelectAll).toHaveBeenCalledTimes(1);
        expect(onExit).toHaveBeenCalledTimes(1);
        // 未全选 → 线框图标。
        const toggleIcon = () => renderer.root.findAllByProps({testID: 'chat-session-batch-select-all'}).find(n => typeof n.props.icon === 'string')!.props.icon as string;
        expect(toggleIcon()).toBe('checkbox-multiple-marked-circle-outline');
        // 宿主重渲染换上「已全选」的元素：开关换填实。
        act(() => {
            renderer.update(subrowElement({batchActive: true, batchTop: batchTopRow('chat-session-batch', 2, true, {onExit, onSelectAll})}));
        });
        expect(toggleIcon()).toBe('checkbox-multiple-marked-circle');
    });

    it('会话普通态：右上角只有新建会话一颗，没有批量头部元素', () => {
        const renderer = renderSubrow();
        expect(renderer.root.findAllByProps({testID: 'chat-session-batch-select-all'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-session-batch-exit'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-session-batch-count'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-new-session'}).length).toBeGreaterThan(0);
    });

    it('无项目时会话新建 disabled', () => {
        const renderer = renderSubrow({hasProject: false});
        const instances = renderer.root.findAllByProps({testID: 'chat-new-session'});
        expect(instances[0]!.props.disabled).toBe(true);
        expect(instances.some(instance => instance.props.disabled === true && instance.props.onPress === undefined)).toBe(true);
    });

    it('正常态新建可点，testID 与 accessibilityLabel 齐备', () => {
        const onCreateSession = jest.fn();
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <ChatSubrow
                    value="sessions"
                    onChange={jest.fn()}
                    batchActive={false}
                    hasProject={true}
                    onCreateSession={onCreateSession}
                    fileToolbar={{hasBrowser: true, createMenu: {visible: false, open: jest.fn(), onClose: jest.fn(), items: []}}}
                />,
            );
        });
        mounted.push(renderer);
        const button = renderer.root.findByProps({testID: 'chat-new-session'});
        expect(button.props.disabled).toBe(false);
        expect(button.props.accessibilityLabel).toBeTruthy();
        button.props.onPress();
        expect(onCreateSession).toHaveBeenCalledTimes(1);
    });

    it('标签按 testID 约定渲染并触发 onChange', () => {
        const onChange = jest.fn();
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <ChatSubrow
                    value="sessions"
                    onChange={onChange}
                    batchActive={false}
                    hasProject={true}
                    onCreateSession={jest.fn()}
                    fileToolbar={{hasBrowser: true, createMenu: {visible: false, open: jest.fn(), onClose: jest.fn(), items: []}}}
                />,
            );
        });
        mounted.push(renderer);
        expect(renderer.root.findAllByProps({testID: 'chat-tabs-sessions'}).length).toBeGreaterThan(0);
        const workspaceTab = renderer.root.findByProps({testID: 'chat-tabs-workspace'});
        workspaceTab.props.onPress();
        expect(onChange).toHaveBeenCalledWith('projects');
    });
});

describe('T-M6：ChatSubrow 项目工作区分支', () => {
    it('普通态右上角只有新建一颗（plus-square 入口，浮层菜单归宿主），不再有「更多」与多选入口', () => {
        const openCreateMenu = jest.fn();
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <ChatSubrow
                    value="projects"
                    onChange={jest.fn()}
                    batchActive={false}
                    hasProject={true}
                    onCreateSession={jest.fn()}
                    fileToolbar={{hasBrowser: true, createMenu: {visible: false, open: openCreateMenu, onClose: jest.fn(), items: []}}}
                />,
            );
        });
        mounted.push(renderer);
        expect(renderer.root.findAllByProps({testID: 'chat-new-session'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-manage-files'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-manage-sessions'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-more-actions'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-new-entry'}).length).toBeGreaterThan(0);
        pressByTestId(renderer, 'chat-new-entry');
        expect(openCreateMenu).toHaveBeenCalledTimes(1);
    });

    it('浏览器未挂载（快照 null，无项目）：新建不渲染，Tabs 保留可切', () => {
        // 无项目时 projectVfsRef 恒 null，新建按钮留着就是点了静默无反应的死按钮。
        const renderer = renderSubrow({value: 'projects', fileToolbar: {hasBrowser: false}});
        expect(renderer.root.findAllByProps({testID: 'chat-new-entry'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-tabs-workspace'}).length).toBeGreaterThan(0);
    });

    it('文件批量态：与会话批量共用 batchTop 槽位——工作区一路的行元素渲染在标题行，Tabs 禁用不消失', () => {
        const onExit = jest.fn();
        const onSelectAll = jest.fn();
        const renderer = renderSubrow({
            value: 'projects',
            batchActive: true,
            batchTop: batchTopRow('chat-workspace-batch', 3, true, {onExit, onSelectAll}),
        });
        // 批量态标签开关常驻但禁用（会话与文件批量都不该切标签）。
        const tabState = (testID: string) => renderer.root.findAllByProps({testID}).find(instance => instance.props.accessibilityState != null)!.props.accessibilityState;
        expect(tabState('chat-tabs-sessions').disabled).toBe(true);
        expect(tabState('chat-tabs-workspace').disabled).toBe(true);
        // 头部计数与开关来自转交的行元素（工作区一路的 testID 前缀）。
        expect(renderer.root.findByProps({testID: 'chat-workspace-batch-count'}).props.children).toBe('已选 3 项');
        pressByTestId(renderer, 'chat-workspace-batch-exit');
        pressByTestId(renderer, 'chat-workspace-batch-select-all');
        expect(onExit).toHaveBeenCalledTimes(1);
        expect(onSelectAll).toHaveBeenCalledTimes(1);
        // 头部没有删除 / 移动（在底部操作胶囊里，BatchMode 渲染）。
        expect(renderer.root.findAllByProps({testID: 'chat-workspace-batch-delete'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-workspace-batch-move'})).toHaveLength(0);
    });

    it('批量态头部不渲染新建：batchTop 整段顶替普通行（宿主只转交当前可见那一路）', () => {
        const renderer = renderSubrow({
            value: 'projects',
            batchActive: true,
            batchTop: batchTopRow('chat-workspace-batch', 1, false, {onExit: jest.fn(), onSelectAll: jest.fn()}),
        });
        expect(renderer.root.findByProps({testID: 'chat-workspace-batch-count'}).props.children).toBe('已选 1 项');
        expect(renderer.root.findAllByProps({testID: 'chat-new-entry'})).toHaveLength(0);
        // 批量态不渲染普通行的按钮组：会话新建也不在（批量态整行让给 batchTop）。
        expect(renderer.root.findAllByProps({testID: 'chat-new-session'})).toHaveLength(0);
    });
});
