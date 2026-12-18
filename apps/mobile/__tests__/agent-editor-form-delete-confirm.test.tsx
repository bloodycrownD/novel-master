/**
 * AgentEditorForm 失效配置的删除确认（T-AC3-2, T-AC3-3）：
 * 恢复卡上的「删除」→ 确认弹窗文案用 wire 解析出的 name；name 无效时回退 agentId。
 * 表单迁到 SettingsPage + SettingsCard 后走真实组件渲染，删除是卡上的 ui Button（按朗读文案定位）。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Result, type AppError} from '@novel-master/core/common';
import type {ProviderListItem} from '@novel-master/core/service/provider';
import type {SavedModel} from '@novel-master/core/model/provider';
import type {AppConfirmChoice, AppConfirmRequest} from '@/lib/app-confirm';

import {coreT} from '@/lib/utils/i18n/core';
import {UiHost} from './helpers/ui-test-utils';

const TOKENS = {background: '#fff', surface: '#f8f8f8', surfaceVariant: '#eee', surfaceElevated: '#fff', text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ccc', borderLight: '#ddd', primary: '#007aff', danger: '#f00', alwaysWhite: '#fff', radiusFull: 999, menuCornerRadius: 12};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));

const mockGetRawWire = jest.fn<(agentId: string) => Promise<Result<unknown | null, AppError>>>();
const mockListAgentIds = jest.fn<() => Promise<Result<readonly string[], AppError>>>();
const mockGoBack = jest.fn();
const mockShowToast = jest.fn();

jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));

// 固定引用：hook 的 useCallback 以 agents 对象为依赖，get() 每次返回新对象会无限重跑加载。
const mockAgents = {registry: {getRawWire: mockGetRawWire, listAgentIds: mockListAgentIds, delete: jest.fn<(agentId: string, projectId?: string) => Promise<Result<void, AppError>>>()}, state: {getCurrentModelId: jest.fn<() => Promise<Result<string | undefined, AppError>>>().mockResolvedValue(Result.ok(undefined))}, providers: {list: jest.fn<() => Promise<Result<ProviderListItem[], AppError>>>().mockResolvedValue(Result.ok([]))}, providerModels: {savedList: jest.fn<(providerId: string) => Promise<Result<SavedModel[], AppError>>>().mockResolvedValue(Result.ok([])), getSavedById: jest.fn<(savedModelId: string) => Promise<Result<SavedModel | null, AppError>>>().mockResolvedValue(Result.ok(null))}, exportYaml: jest.fn(), importYaml: jest.fn(), assessStoredConfig: fakeAssessStoredConfig, storedConfigLabels: fakeStoredConfigLabels};
// 树内组件已切 registry 取件（spec §10.4）：Container.get 接 fake-services 槽，beforeEach 里 fakeServices('agents', …) 填替身。
jest.mock('@/lib/container', () => ({Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)}}));

import {fakeServices, resetFakeServices} from '../test-utils/fake-services';
import {fakeAssessStoredConfig, fakeStoredConfigLabels} from '../test-utils/agents-fakes';

jest.mock('@react-navigation/native', () => ({useNavigation: () => ({goBack: mockGoBack, push: jest.fn()})}));
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual<typeof import('react-native-safe-area-context')>('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

import {AgentEditorForm} from '@/components/agents/AgentEditorForm';

// 确认弹窗桥替身：默认按「无选择」收场（取消侧，组件不继续动作）。
const mockAppConfirm = jest.fn<(request: AppConfirmRequest) => Promise<AppConfirmChoice>>();
jest.mock('@/lib/app-confirm', () => ({AppConfirm: {confirm: (request: AppConfirmRequest) => mockAppConfirm(request)}}));

const agentId = 'agent-broken-001';
const agentName = '失效写作助手';
const invalidWireWithName = {schemaVersion: 1, name: agentName, prompts: {blocks: {}}};

async function renderInvalidEditor(wire: unknown) {
    mockGetRawWire.mockResolvedValue(Result.ok(wire));
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        tree = TestRenderer.create(
            <UiHost>
                <AgentEditorForm agentId={agentId} />
            </UiHost>,
        );
        for (let i = 0; i < 10; i++) {
            await Promise.resolve();
        }
    });
    return tree;
}

function pressDeleteButton(root: TestRenderer.ReactTestInstance) {
    // 迁移后 labels 是 descriptor，渲染层用 coreT 转成中文；断言也要比解析后的文案。
    const deleteLabel = coreT({key: 'label.agent.action_delete'});
    const deleteButton = root.findAll(node => node.props?.accessibilityLabel === deleteLabel && typeof node.props.onPress === 'function')[0];
    expect(deleteButton).toBeDefined();
    act(() => {
        deleteButton.props.onPress();
    });
}

describe('AgentEditorForm delete confirm (T-AC3-2, T-AC3-3)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        resetFakeServices();
        fakeServices('agents', mockAgents);
        mockAppConfirm.mockResolvedValue(null);
    });

    it('失效配置恢复卡在页面上：返回 / 删除两个按钮都在，没有覆盖默认入口', async () => {
        const tree = await renderInvalidEditor(invalidWireWithName);
        const root = tree.root;

        expect(root.findAll(node => node.props?.testID === 'agent-editor').length).toBeGreaterThan(0);
        expect(root.findAll(node => node.props?.testID === 'agent-editor-invalid-card').length).toBeGreaterThan(0);
        expect(root.findAll(node => node.props?.accessibilityLabel === coreT({key: 'label.agent.action_back'}) && typeof node.props.onPress === 'function').length).toBeGreaterThan(0);
        // prompts.blocks 形态是「损坏」：有覆盖默认入口。
        expect(root.findAll(node => node.props?.accessibilityLabel === coreT({key: 'label.agent.action_overwrite_default'}) && typeof node.props.onPress === 'function').length).toBeGreaterThan(0);
    });

    it('失效配置删除确认展示 wire 解析的 name', async () => {
        const tree = await renderInvalidEditor(invalidWireWithName);
        pressDeleteButton(tree.root);

        expect(mockAppConfirm).toHaveBeenCalledWith({title: '删除 Agent', message: `删除 Agent「${agentName}」？`, cancel: {label: '取消'}, confirm: {label: '删除', danger: true}});
    });

    it('wire 无有效 name 时回退 agentId', async () => {
        const tree = await renderInvalidEditor({schemaVersion: 1, prompts: {blocks: {}}});
        pressDeleteButton(tree.root);

        expect(mockAppConfirm).toHaveBeenCalledWith({title: '删除 Agent', message: `删除 Agent「${agentId}」？`, cancel: {label: '取消'}, confirm: {label: '删除', danger: true}});
    });

    it('加载失败（registry 无此智能体）同样走恢复卡：只有返回与删除，删除确认回退 agentId', async () => {
        const tree = await renderInvalidEditor(null);
        const root = tree.root;

        expect(root.findAll(node => node.props?.accessibilityLabel === coreT({key: 'label.agent.action_overwrite_default'})).length).toBe(0);
        pressDeleteButton(root);
        expect(mockAppConfirm).toHaveBeenCalledWith({title: '删除 Agent', message: `删除 Agent「${agentId}」？`, cancel: {label: '取消'}, confirm: {label: '删除', danger: true}});
    });
});
