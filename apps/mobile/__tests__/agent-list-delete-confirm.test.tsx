/**
 * AgentList 单条删除确认（T-AC3-1, T-AC3-3）：行尾「更多」→ 删除 → 确认弹窗文案用 definition.name；
 * name 为空时回退 agentId；失效配置行的菜单只有删除。
 * 行菜单统一到 PopoverMenu 后走真实组件渲染：入口 testID 仍是 `agent-menu-<id>`，
 * 卡片是 `agent-menu-content-<id>`，按项的 accessibilityLabel（中文文案）断言。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Result, type AppError} from '@novel-master/core/common';
import type {AppConfirmChoice, AppConfirmRequest} from '@/lib/app-confirm';
import {UiHost, openPopoverMenu, popoverItemLabels, pressPopoverItem} from './helpers/ui-test-utils';


const TOKENS = {background: '#fff', surface: '#f8f8f8', surfaceVariant: '#eee', surfaceElevated: '#fff', text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ccc', borderLight: '#ddd', primary: '#007aff', primaryContainer: '#d6e6ff', onPrimaryContainer: '#003a70', onSurfaceVariant: '#444', danger: '#f00', alwaysWhite: '#fff', radiusFull: 999, menuCornerRadius: 12};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));

const mockListAgentIds = jest.fn<(projectId?: string) => Promise<Result<readonly string[], AppError>>>();
const mockGetRawWire = jest.fn<(agentId: string) => Promise<Result<unknown | null, AppError>>>();
const mockShowToast = jest.fn();

jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual<typeof import('react-native-safe-area-context')>('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));
jest.mock('@react-navigation/native', () => {
    const mockReact = require('react');
    return {
        useNavigation: () => ({navigate: jest.fn()}),
        useFocusEffect: (cb: () => void | (() => void)) => mockReact.useEffect(cb, []),
    };
});
jest.mock('@/lib/hooks/common/useDismissOverlaysOnBlur', () => ({useDismissOverlaysOnBlur: () => undefined}));
jest.mock('@/lib/hooks/common/useBatchBackExit', () => ({useBatchBackExit: jest.fn()}));
jest.mock('@/components/context/HeaderContext', () => ({useStackOverrideSetter: () => () => undefined}));
jest.mock('@/ui/dialog/TextPromptModal', () => ({TextPromptModal: () => null}));
// 树内组件已切 registry 取件（spec §10.4）：Container.get 接 fake-services 槽，beforeEach 里 fakeServices 逐槽填替身。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

const mockAgentsService = {registry: {listAgentIds: mockListAgentIds, getRawWire: mockGetRawWire}, state: {getCurrentModelId: jest.fn<() => Promise<Result<string | undefined, AppError>>>().mockResolvedValue(Result.ok(undefined))}, assessStoredConfig: fakeAssessStoredConfig, storedConfigLabels: fakeStoredConfigLabels};
const mockProvidersService = {modelLabelText: jest.fn<(savedModelId: string) => Promise<string>>().mockResolvedValue('gpt-4')};

import {fakeServices, resetFakeServices} from '../test-utils/fake-services';
import {fakeAssessStoredConfig, fakeStoredConfigLabels} from '../test-utils/agents-fakes';

import {AgentList} from '@/components/agents/AgentList';

// 确认弹窗桥替身：默认按「无选择」收场（取消侧，组件不继续动作）。
const mockAppConfirm = jest.fn<(request: AppConfirmRequest) => Promise<AppConfirmChoice>>();
jest.mock('@/lib/app-confirm', () => ({AppConfirm: {confirm: (request: AppConfirmRequest) => mockAppConfirm(request)}}));

const agentId = 'agent-1730123456789';
const agentName = '我的写作助手';
const validWire = {schemaVersion: 1, name: agentName, prompts: {system: 'hi', persist: {}, dynamic: {}}, runtime: {maxSteps: 5}};
const namelessWire = {schemaVersion: 1, name: '   ', prompts: {blocks: {}}};

/** 渲染列表并点行尾 ⋮ 打开 PopoverMenu，返回浮窗卡片节点。 */
async function openRowMenu(wire: unknown) {
    mockListAgentIds.mockResolvedValue(Result.ok([agentId]));
    mockGetRawWire.mockResolvedValue(Result.ok(wire));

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
    return openPopoverMenu(root, `agent-menu-${agentId}`, `agent-menu-content-${agentId}`);
}

describe('AgentList delete confirm (T-AC3-1, T-AC3-3)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        resetFakeServices();
        fakeServices('agents', mockAgentsService);
        fakeServices('providers', mockProvidersService);
        mockAppConfirm.mockResolvedValue(null);
    });

    it('单条删除确认展示 definition.name 而非裸 id', async () => {
        const card = await openRowMenu(validWire);

        await act(async () => {
            pressPopoverItem(card, '删除');
        });
        expect(mockAppConfirm).toHaveBeenCalledWith({title: '删除 Agent', message: `删除 Agent「${agentName}」？`, cancel: {label: '取消'}, confirm: {label: '删除', danger: true}});
    });

    it('name 为空时回退 agentId；失效配置行的菜单只有删除', async () => {
        const card = await openRowMenu(namelessWire);

        expect(popoverItemLabels(card)).toEqual(['删除']);
        await act(async () => {
            pressPopoverItem(card, '删除');
        });
        expect(mockAppConfirm).toHaveBeenCalledWith({title: '删除 Agent', message: `删除 Agent「${agentId}」？`, cancel: {label: '取消'}, confirm: {label: '删除', danger: true}});
    });

    it('有效配置行的菜单有重命名 / 复制 / 删除三项', async () => {
        const card = await openRowMenu(validWire);

        expect(popoverItemLabels(card)).toEqual(['重命名', '复制', '删除']);
    });
});
