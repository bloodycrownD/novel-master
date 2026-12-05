/**
 * T-U1（Step 11 的 ChatSubrow 部分）：顶栏 subrow 的标签与新建按钮——
 * 普通态右上角只剩新建一颗（会话 = 新建会话、项目工作区 = 新建文件/目录）、
 * 无项目时新建 disabled、testID 按 spec 命名。
 * T-M6（Step 11）：项目工作区标签渲染新建（不再有顶部「更多」与多选入口）；
 * batchActive 为合成布尔，批量态头部 = ✕ + 已选数 + 全选开关（BatchHeader 接管，
 * 会话 / 文件两套镜像按激活方取值）；批量操作在宿主的底部胶囊，头部不再有删除 / 移动。
 */
import {afterEach, describe, expect, it, jest} from '@jest/globals';
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {ChatSubrow} from '@/lib/components/chat/ChatSubrow';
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
    selectedCount?: number;
    allSelected?: boolean;
    value?: 'sessions' | 'projects';
    fileToolbar?: Partial<{hasBrowser: boolean; onCreateEntry: () => void}>;
    fileBatch?: Partial<{active: boolean; count: number; allSelected: boolean; onSelectAll: () => void; onExit: () => void}>;
};

function renderSubrow(overrides: SubrowOverrides = {}) {
    const onChange = jest.fn();
    const onCreateSession = jest.fn();
    const onExitBatch = jest.fn();
    const onSelectAll = jest.fn();
    const fileToolbar = {
        hasBrowser: true,
        createMenu: {visible: false, open: jest.fn(), onClose: jest.fn(), items: []},
        ...overrides.fileToolbar,
    };
    const fileBatch = {
        active: false,
        count: 0,
        allSelected: false,
        onSelectAll: jest.fn(),
        onExit: jest.fn(),
        ...overrides.fileBatch,
    };
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(
            <ChatSubrow
                value={overrides.value ?? 'sessions'}
                onChange={onChange}
                batchActive={overrides.batchActive ?? false}
                hasProject={overrides.hasProject ?? true}
                onCreateSession={onCreateSession}
                selectedCount={overrides.selectedCount ?? 0}
                allSelected={overrides.allSelected ?? false}
                onExitBatch={onExitBatch}
                onSelectAll={onSelectAll}
                fileToolbar={fileToolbar}
                fileBatch={fileBatch}
            />,
        );
    });
    mounted.push(renderer);
    return {renderer, onChange, onCreateSession, onExitBatch, onSelectAll, fileToolbar, fileBatch};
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
    it('会话批量态：头部 = ✕ + 已选数 + 全选开关，没有新建 / 管理入口；标签变淡禁用不消失', () => {
        const {renderer} = renderSubrow({batchActive: true, selectedCount: 0});
        expect(renderer.root.findAllByProps({testID: 'chat-new-session'})).toHaveLength(0);
        // 全选开关与退出都在（删除 / 移动等操作已挪到底部胶囊，头部没有删除按钮）。
        expect(renderer.root.findAllByProps({testID: 'chat-session-batch-select-all'}).length).toBeGreaterThan(0);
        expect(renderer.root.findAllByProps({testID: 'chat-session-batch-exit'}).length).toBeGreaterThan(0);
        expect(renderer.root.findAllByProps({testID: 'chat-batch-count'}).length).toBeGreaterThan(0);
        // 标签开关常驻但禁用：不能再切标签。
        const tab = renderer.root.findAllByProps({testID: 'chat-tabs-sessions'}).find(instance => instance.props.accessibilityState != null)!;
        expect(tab.props.accessibilityState.disabled).toBe(true);
    });

    it('会话批量态：全选开关触发 onSelectAll，✕ 触发 onExitBatch；已全选时开关换填实图标', () => {
        const {renderer, onSelectAll, onExitBatch} = renderSubrow({batchActive: true, selectedCount: 2, allSelected: true});
        pressByTestId(renderer, 'chat-session-batch-select-all');
        pressByTestId(renderer, 'chat-session-batch-exit');
        expect(onSelectAll).toHaveBeenCalledTimes(1);
        expect(onExitBatch).toHaveBeenCalledTimes(1);
        // 已全选 → 填实图标（paper 图标名），朗读标签翻到「全不选」。
        const toggle = renderer.root.findAllByProps({testID: 'chat-session-batch-select-all'}).find(n => typeof n.props.icon === 'string')!;
        expect(toggle.props.icon).toBe('checkbox-multiple-marked-circle');
        expect(toggle.props.accessibilityLabel).toBe('全不选');
    });

    it('会话普通态：右上角只有新建会话一颗，没有全选 / ✕ / 管理入口', () => {
        const {renderer} = renderSubrow();
        expect(renderer.root.findAllByProps({testID: 'chat-session-batch-select-all'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-session-batch-exit'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-batch-count'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-new-session'}).length).toBeGreaterThan(0);
    });

    it('无项目时会话新建 disabled', () => {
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

describe('T-M6：ChatSubrow 项目工作区分支', () => {
    it('普通态右上角只有新建一颗（plus-square 入口，浮层菜单归宿主），不再有「更多」与多选入口', () => {
        const {renderer, fileToolbar} = renderSubrow({value: 'projects'});
        expect(renderer.root.findAllByProps({testID: 'chat-new-session'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-manage-files'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-manage-sessions'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-more-actions'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-new-entry'}).length).toBeGreaterThan(0);
        pressByTestId(renderer, 'chat-new-entry');
        expect(fileToolbar.createMenu.open).toHaveBeenCalledTimes(1);
    });

    it('浏览器未挂载（快照 null，无项目）：新建不渲染，Tabs 保留可切', () => {
        // 无项目时 projectVfsRef 恒 null，新建按钮留着就是点了静默无反应的死按钮。
        const {renderer} = renderSubrow({value: 'projects', fileToolbar: {hasBrowser: false}});
        expect(renderer.root.findAllByProps({testID: 'chat-new-entry'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-tabs-workspace'}).length).toBeGreaterThan(0);
    });

    it('文件批量态：Tabs 禁用不消失，头部 ✕ / 已选数 / 全选绑定文件批量镜像', () => {
        const {renderer, fileBatch} = renderSubrow({
            value: 'projects',
            batchActive: true,
            fileBatch: {active: true, count: 3, allSelected: true},
        });
        // 批量态标签开关常驻但禁用（会话与文件批量都不该切标签）。
        const tabState = (testID: string) => renderer.root.findAllByProps({testID}).find(instance => instance.props.accessibilityState != null)!.props.accessibilityState;
        expect(tabState('chat-tabs-sessions').disabled).toBe(true);
        expect(tabState('chat-tabs-workspace').disabled).toBe(true);
        // 头部计数与开关来自文件批量快照而非会话批量。
        expect(renderer.root.findByProps({testID: 'chat-batch-count'}).props.children).toBe('已选 3 项');
        pressByTestId(renderer, 'chat-file-batch-exit');
        pressByTestId(renderer, 'chat-file-batch-select-all');
        expect(fileBatch.onExit).toHaveBeenCalledTimes(1);
        expect(fileBatch.onSelectAll).toHaveBeenCalledTimes(1);
        // 头部没有删除 / 移动（在底部操作胶囊里，宿主渲染）。
        expect(renderer.root.findAllByProps({testID: 'chat-file-batch-delete'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-file-batch-move'})).toHaveLength(0);
    });

    it('文件批量态头部不渲染面包屑与新建；会话批量镜像让位给文件批量', () => {
        const {renderer} = renderSubrow({value: 'projects', batchActive: true, selectedCount: 9, fileBatch: {active: true, count: 1}});
        expect(renderer.root.findByProps({testID: 'chat-batch-count'}).props.children).toBe('已选 1 项');
        expect(renderer.root.findAllByProps({testID: 'chat-new-entry'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-session-batch-select-all'})).toHaveLength(0);
    });
});
