/**
 * AgentList 单条删除确认（T-AC3-1, T-AC3-3）：行尾「更多」→ 删除 → Alert 文案用 definition.name；
 * name 为空时回退 agentId；失效配置行的菜单只有删除。
 * 列表迁到 ListRow 后走真实组件渲染：行菜单入口 testID 是 `agent-menu-<id>`。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Alert} from 'react-native';
import {UiHost} from './helpers/ui-test-utils';

const TOKENS = {background: '#fff', surface: '#f8f8f8', surfaceVariant: '#eee', surfaceElevated: '#fff', text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ccc', borderLight: '#ddd', primary: '#007aff', primaryContainer: '#d6e6ff', onPrimaryContainer: '#003a70', onSurfaceVariant: '#444', danger: '#f00', alwaysWhite: '#fff', radiusFull: 999, menuCornerRadius: 12};
jest.mock('@/theme/ThemeProvider', () => ({useTheme: () => ({tokens: TOKENS})}));
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));

const mockListAgentIds = jest.fn();
const mockGetRawWire = jest.fn();
const mockShowToast = jest.fn();
let capturedMenuItems: ReadonlyArray<{label: string; action: string}> | undefined;
let capturedMenuOnSelect: ((action: string) => void) | undefined;

jest.mock('@/shell/providers/ToastHost', () => ({useToast: () => ({showToast: mockShowToast})}));
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));
jest.mock('@react-navigation/native', () => {
    const mockReact = require('react');
    return {
        useNavigation: () => ({navigate: jest.fn()}),
        useFocusEffect: (cb: () => void | (() => void)) => mockReact.useEffect(cb, []),
    };
});
jest.mock('@/lib/hooks/common/useDismissOverlaysOnBlur', () => ({useDismissOverlaysOnBlur: () => undefined}));
jest.mock('@/lib/hooks/common/useBatchBackExit', () => ({useBatchBackExit: jest.fn()}));
jest.mock('@/navigation/HeaderContext', () => ({useStackOverrideSetter: () => () => undefined}));
jest.mock('@/components/ui/TextPromptModal', () => ({TextPromptModal: () => null}));
jest.mock('@/lib/service/services', () => ({
    Services: {get: () => ({agents: {registry: {listAgentIds: mockListAgentIds, getRawWire: mockGetRawWire}, state: {getCurrentModelId: jest.fn().mockResolvedValue({ok: true, value: null})}}, providers: {modelLabel: jest.fn().mockResolvedValue({ok: true, value: 'gpt-4'})}})},
}));
// 行菜单只留「当前条目 + 选择回调」两个观测点。
jest.mock('@/ui/sheet/BottomSheetMenu', () => {
    const mockReact = require('react');
    return {
        BottomSheetMenu: ({visible, items, onSelect}: {visible: boolean; items: ReadonlyArray<{label: string; action: string}>; onSelect: (action: string) => void}) => {
            if (!visible) return null;
            capturedMenuItems = items;
            capturedMenuOnSelect = onSelect;
            return mockReact.createElement('View', {testID: 'bottom-sheet-menu'});
        },
    };
});

import {AgentList} from '@/components/agent/AgentList';

const agentId = 'agent-1730123456789';
const agentName = '我的写作助手';
const validWire = {schemaVersion: 1, name: agentName, prompts: {system: 'hi', persist: {}, dynamic: {}}, runtime: {maxSteps: 5}};
const namelessWire = {schemaVersion: 1, name: '   ', prompts: {blocks: {}}};

async function openRowMenu(wire: unknown) {
    mockListAgentIds.mockResolvedValue([agentId]);
    mockGetRawWire.mockResolvedValue(wire);
    capturedMenuItems = undefined;
    capturedMenuOnSelect = undefined;

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(
            <UiHost>
                <AgentList />
            </UiHost>,
        );
        for (let i = 0; i < 40; i++) {
            await Promise.resolve();
        }
    });
    const root = renderer.root;
    expect(root.findAll(node => node.props?.testID === `agent-row-${agentId}`).length).toBeGreaterThan(0);
    await act(async () => {
        root.findAll(node => node.props?.testID === `agent-menu-${agentId}` && typeof node.props.onPress === 'function')[0].props.onPress();
    });
    expect(root.findAll(node => node.props?.testID === 'bottom-sheet-menu').length).toBeGreaterThan(0);
    await act(async () => {
        capturedMenuOnSelect?.('delete');
    });
}

describe('AgentList delete confirm (T-AC3-1, T-AC3-3)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    });

    it('单条删除确认展示 definition.name 而非裸 id', async () => {
        await openRowMenu(validWire);

        expect(Alert.alert).toHaveBeenCalledWith('删除 Agent', `删除 Agent「${agentName}」？`, expect.any(Array));
    });

    it('name 为空时回退 agentId；失效配置行的菜单只有删除', async () => {
        await openRowMenu(namelessWire);

        expect(capturedMenuItems?.map(item => item.action)).toEqual(['delete']);
        expect(Alert.alert).toHaveBeenCalledWith('删除 Agent', `删除 Agent「${agentId}」？`, expect.any(Array));
    });

    it('有效配置行的菜单有重命名 / 复制 / 删除三项', async () => {
        await openRowMenu(validWire);

        expect(capturedMenuItems?.map(item => item.action)).toEqual(['rename', 'duplicate', 'delete']);
    });
});
