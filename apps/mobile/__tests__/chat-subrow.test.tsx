/**
 * T-U1（Step 11 的 ChatSubrow 部分）：顶栏 subrow 的标签与新建按钮——
 * 批量态下新建按钮不渲染、无项目时新建 disabled、testID 按 spec 命名。
 * T-M6（Step 11）：项目工作区标签渲染多选 / 新建 / 更多、会话标签渲染新建会话 /
 * 多选；batchActive 为合成布尔，文件批量态下不渲染 Tabs；文件批量头部绑定 handle.batch。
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
    value?: 'sessions' | 'projects';
    fileToolbar?: Partial<{hasBrowser: boolean; canSelect: boolean; onEnterBatch: () => void; moreMenu: unknown}>;
    fileBatch?: Partial<{active: boolean; count: number; canMove: boolean; allSelected: boolean; onMove: () => void; onRemove: () => void; onSelectAll: () => void; onExit: () => void}>;
};

function renderSubrow(overrides: SubrowOverrides = {}) {
    const onChange = jest.fn();
    const onCreateSession = jest.fn();
    const fileToolbar = {
        hasBrowser: true,
        canSelect: true,
        onEnterBatch: jest.fn(),
        moreMenu: {visible: false, items: [], open: jest.fn(), close: jest.fn(), onSelect: jest.fn()},
        ...overrides.fileToolbar,
    };
    const fileBatch = {
        active: false,
        count: 0,
        canMove: false,
        allSelected: false,
        onMove: jest.fn(),
        onRemove: jest.fn(),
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
                allSelected={false}
                onEnterBatch={() => undefined}
                onExitBatch={() => undefined}
                onSelectAll={() => undefined}
                onBatchDeleteRequest={() => undefined}
                fileToolbar={fileToolbar}
                fileBatch={fileBatch}
            />,
        );
    });
    mounted.push(renderer);
    return {renderer, onChange, onCreateSession, fileToolbar, fileBatch};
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
    it('批量态：标签变淡禁用不消失、右侧 ❌ 退出、右侧删除（没选中时置灰且不挂回调）+ 全选开关', () => {
        const {renderer} = renderSubrow({batchActive: true, selectedCount: 0});
        expect(renderer.root.findAllByProps({testID: 'chat-new-session'})).toHaveLength(0);
        // paper 层实例 disabled=true 且 onPress 被卸掉——缺哪一条本断言都会红。
        const deletes = renderer.root.findAllByProps({testID: 'batch-delete'});
        expect(deletes.length).toBeGreaterThan(1);
        expect(deletes.some(instance => instance.props.disabled === true && instance.props.onPress === undefined)).toBe(true);
        expect(renderer.root.findAllByProps({testID: 'batch-select-all'}).length).toBeGreaterThan(0);
        expect(renderer.root.findAllByProps({testID: 'batch-exit'}).length).toBeGreaterThan(0);
        expect(renderer.root.findAllByProps({testID: 'chat-manage-sessions'})).toHaveLength(0);
        // 标签开关常驻但禁用：不能再切标签。
        const tab = renderer.root.findAllByProps({testID: 'chat-tabs-sessions'}).find(instance => instance.props.accessibilityState != null)!;
        expect(tab.props.accessibilityState.disabled).toBe(true);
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

describe('T-M6：ChatSubrow 按标签渲染文件域按钮与文件批量头部', () => {
    it('项目工作区标签：多选 / 更多两个主题色按钮（新建收进更多），动作转发 fileToolbar；无新建会话', () => {
        const {renderer, fileToolbar} = renderSubrow({value: 'projects'});
        expect(renderer.root.findAllByProps({testID: 'chat-new-session'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-manage-sessions'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-new-entry'})).toHaveLength(0);
        // paper 层实例带 iconColor：两枚都是主题色（tokens.primary 由测试 theme 给定）。
        const iconColorOf = (testID: string) => renderer.root.findAll(node => node.props.testID === testID && typeof node.props.iconColor === 'string')[0]!.props.iconColor as string;
        expect(iconColorOf('chat-manage-files')).toBe(iconColorOf('chat-more-actions'));
        pressByTestId(renderer, 'chat-manage-files');
        pressByTestId(renderer, 'chat-more-actions');
        expect(fileToolbar.onEnterBatch).toHaveBeenCalledTimes(1);
        expect((fileToolbar.moreMenu as {open: jest.Mock}).open).toHaveBeenCalledTimes(1);
    });

    it('浏览器未挂载（快照 null，无项目）：文件域按钮组整体不渲染，Tabs 保留可切', () => {
        // 无项目时 projectVfsRef 恒 null，按钮留着就是点了静默无反应的死按钮——
        // 与多选的 canSelect 门控同形态整体隐藏。
        const {renderer, fileToolbar} = renderSubrow({value: 'projects', fileToolbar: {hasBrowser: false, canSelect: false}});
        expect(renderer.root.findAllByProps({testID: 'chat-manage-files'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-more-actions'})).toHaveLength(0);
        // 标签切换器仍在：无项目也能切标签（ChatSubrow 注释的既有语义）。
        expect(renderer.root.findAllByProps({testID: 'chat-tabs-workspace'}).length).toBeGreaterThan(0);
    });

    it('会话标签：新建会话 / 多选，无文件域按钮', () => {
        const {renderer, fileToolbar} = renderSubrow({value: 'sessions'});
        expect(renderer.root.findAllByProps({testID: 'chat-manage-files'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-more-actions'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-new-session'}).length).toBeGreaterThan(0);
        pressByTestId(renderer, 'chat-manage-sessions');
        expect(fileToolbar.onEnterBatch).not.toHaveBeenCalled();
    });

    it('文件批量态：Tabs 禁用不消失，头部 ❌ / 已选数 / 移动 / 删除 / 全选绑定文件批量镜像', () => {
        const onMove = jest.fn();
        const onRemove = jest.fn();
        const onSelectAll = jest.fn();
        const onExit = jest.fn();
        const {renderer} = renderSubrow({
            value: 'projects',
            batchActive: true,
            fileBatch: {active: true, count: 3, canMove: true, onMove, onRemove, onSelectAll, onExit},
        });
        // 批量态标签开关常驻但禁用（会话与文件批量都不该切标签）。
        const tabState = (testID: string) => renderer.root.findAllByProps({testID}).find(instance => instance.props.accessibilityState != null)!.props.accessibilityState;
        expect(tabState('chat-tabs-sessions').disabled).toBe(true);
        expect(tabState('chat-tabs-workspace').disabled).toBe(true);
        // 头部计数来自文件批量快照而非会话批量。
        expect(renderer.root.findByProps({testID: 'chat-batch-count'}).props.children).toBe('已选 3 项');
        pressByTestId(renderer, 'chat-file-batch-exit');
        pressByTestId(renderer, 'chat-file-batch-move');
        pressByTestId(renderer, 'chat-file-batch-delete');
        pressByTestId(renderer, 'chat-file-batch-select-all');
        expect(onExit).toHaveBeenCalledTimes(1);
        expect(onMove).toHaveBeenCalledTimes(1);
        expect(onRemove).toHaveBeenCalledTimes(1);
        expect(onSelectAll).toHaveBeenCalledTimes(1);
    });

    it('文件批量头部无勾选时移动 / 删除置灰（canMove=false 与 remove 同条件）', () => {
        const {renderer} = renderSubrow({value: 'projects', batchActive: true, fileBatch: {active: true, count: 0, canMove: false}});
        // IconButton 层实例 disabled=true 且 onPress 被卸掉（与 T-U1 批量删除同判据）。
        const moveNodes = renderer.root.findAllByProps({testID: 'chat-file-batch-move'});
        expect(moveNodes.some(n => n.props.disabled === true && n.props.onPress === undefined)).toBe(true);
        const removeNodes = renderer.root.findAllByProps({testID: 'chat-file-batch-delete'});
        expect(removeNodes.some(n => n.props.disabled === true && n.props.onPress === undefined)).toBe(true);
    });

    it('会话批量态（文件批量未激活）仍是会话批量头部：无移动按钮', () => {
        const {renderer} = renderSubrow({batchActive: true, selectedCount: 2});
        expect(renderer.root.findAllByProps({testID: 'chat-file-batch-move'})).toHaveLength(0);
        expect(renderer.root.findAllByProps({testID: 'chat-file-batch-exit'})).toHaveLength(0);
        expect(renderer.root.findByProps({testID: 'chat-batch-count'}).props.children).toBe('已选 2 项');
        expect(renderer.root.findAllByProps({testID: 'batch-exit'}).length).toBeGreaterThan(0);
    });
});
