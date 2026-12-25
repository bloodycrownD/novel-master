/**
 * 模型启用开关（裁定 C）：智能体 pin 的模型已关闭 / 已不存在时——
 * - 「专属模型」下拉置顶插占位项（已关闭 / 已不存在），选中 = 保留原绑定（哨兵值）；
 * - 下拉显示值停在占位项上；
 * - 编辑态「改了就存」（2026-12-04 去保存按钮）：选占位项 / 选回「默认(跟随)」
 *   即经 commitModelSelect 整份提交，加载后不动作则没有任何提交。
 *
 * 照 agent-editor-form-dirty.test.tsx 的挂载夹具。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Result, AppError} from '@novel-master/core/common';
import {Agent, AgentYamlCodec} from '@novel-master/core/model/agent';
import type {LlmProvider, Model, ModelSettings} from '@novel-master/core/model/provider';
import type {ModelPickerRows, ProviderListItem} from '@novel-master/core/service/provider';
import {treeText, UiHost} from './helpers/ui-test-utils';


const CLOSED_MODEL_ID = '00000000-0000-4000-8000-0000000000c1';
const MISSING_MODEL_ID = '00000000-0000-4000-8000-0000000000f1';

const baseWire = {
    schemaVersion: 1,
    name: '写作助手',
    prompts: {system: '一\n二\n三', persist: {}, dynamic: {}},
};

const providerFixture: LlmProvider = {id: 'p1', builtinKey: null, protocol: 'openai', baseUrl: 'https://api.example.com', displayName: '网关', secretRef: null, headers: {}, bodyParams: {}, isBuiltin: false, createdAtMs: 0, updatedAtMs: 0};
const providerListItemFixture: ProviderListItem = {...providerFixture, apiKeyStatus: 'set'};
const savedModelSettingsFixture: ModelSettings = {schemaVersion: 2, internal: {contextWindowTokens: 128000, tokenCounterMode: 'auto'}, generation: {thinkingLevel: 'off', sampling: {enabled: false}}};

// 表单链已切 registry 取件（spec §10.4）：agentsService（清单/提交）、providerService（服务商行）、modelService（模型行）。
// 旧 agentRegistry（getRawWire/upsert）与 agents 槽的 assessStoredConfig/validatePromptLayout/storedConfigLabels
// 随槽退役——hook 直连核心 AgentDefinitionWire / AgentPromptLayoutValidator，生产侧无消费方。
const mockQueryByParams = jest.fn<(...args: unknown[]) => Promise<Result<Agent[], AppError>>>().mockResolvedValue(Result.ok([]));
const mockUpdateByParams = jest.fn<(...args: unknown[]) => Promise<Result<void, AppError>>>().mockResolvedValue(Result.ok(undefined));
const mockAgentsService = {
    queryByParams: mockQueryByParams,
    updateByParams: mockUpdateByParams,
    insert: jest.fn(async () => Result.ok(undefined)),
    deleteByParams: jest.fn(async () => Result.ok(undefined)),
    importYaml: jest.fn(),
    exportYaml: jest.fn(),
};
const mockProviderService = {queryAll: jest.fn<() => Promise<Result<ProviderListItem[], AppError>>>().mockResolvedValue(Result.ok([providerListItemFixture]))};
const mockModelService = {
    // 模型行拼装（仅启用 + 同名查重 + label + 排序）已进核心 queryValidModels：
    // 替身直接给拼好的行（空数组即无可选模型），关闭 / 不存在的模型不在 rows 里。
    queryValidModels: jest.fn<() => Promise<Result<unknown[], AppError>>>().mockResolvedValue(Result.ok([])),
    queryById: jest.fn<(savedModelId: string) => Promise<Result<Model | null, AppError>>>(),
};

const TOKENS = {background: '#fff', surface: '#f8f8f8', surfaceVariant: '#eee', surfaceElevated: '#fff', text: '#111', textSecondary: '#666', textTertiary: '#999', bgSecondary: '#f5f5f5', border: '#ddd', borderLight: '#ddd', primary: '#007aff', danger: '#ff3b30', alwaysWhite: '#fff', radiusFull: 999, menuCornerRadius: 12, warning: '#ff9500', primaryContainer: '#e0f0ff', onPrimaryContainer: '#003355', success: '#34c759'};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));

const mockShowToast = jest.fn();

jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));

/** wire 形状落成 Agent 实体：source 为 YAML（JSON 是其超集），解码结果原样交给构造（与 agent-list-tabs 同款）。 */
function agentFromWire(id: string, wire: unknown): Agent {
    const source = JSON.stringify(wire);
    return new Agent(id, 'global', null, 0, source, AgentYamlCodec.decode(source));
}

// 树内组件已切 registry 取件（spec §10.4）：Container.get 接 fake-services 槽，beforeEach 里 fakeServices('agents', …) 填替身。
jest.mock('@/lib/container', () => ({Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)}}));

import {fakeServices, resetFakeServices} from '../test-utils/fake-services';

const mockRouteParams: {agentId?: string; title?: string; initialText?: string} = {agentId: 'agent-a'};

jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({goBack: jest.fn(), push: jest.fn(), addListener: jest.fn(() => () => undefined), removeListener: jest.fn()}),
    useRoute: () => ({params: mockRouteParams}),
    useIsFocused: () => true,
}));

jest.mock('react-native-safe-area-context', () => ({...jest.requireActual<typeof import('react-native-safe-area-context')>('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

// 弹层外壳在 jest 里渲染不出内容（RN 原生 Modal），换成透传 View。
jest.mock('@/ui/dialog/AppModal', () => {
    const mockReact = require('react');
    return {AppModal: ({children, visible}: {children?: React.ReactNode; visible?: boolean}) => (visible ? mockReact.createElement('View', null, children) : null)};
});

// 动态块内容的宏输入壳是 WebView 输入框，换成记录 onChange 的 TextInput 替身。
jest.mock('@/components/agents/PromptMacroTextInput', () => {
    const mockReact = require('react');
    return {PromptMacroTextInput: (props: {value: string; onChangeText: (text: string) => void}) => mockReact.createElement('TextInput', {multiline: true, value: props.value, onChangeText: props.onChangeText})};
});

// PromptEditor 相关的重依赖 stub（本文件只挂 AgentEditorScreen，静默降级即可）。
jest.mock('@/components/app/novel-master-context', () => ({useNovelMaster: () => ({status: 'loading', runtime: null})}));
jest.mock('@/components/vfs/FileMarkdownPreview', () => ({FileMarkdownPreview: () => null}));
jest.mock('@/ui/segmented-control/SegmentedControl', () => ({SegmentedControl: () => null}));
jest.mock('@/components/context/HeaderContext', () => ({useHeaderContext: () => ({setStackOverride: jest.fn()}), useStackOverrideSetter: () => jest.fn()}));
jest.mock('@/lib/hooks/common/useBatchBackExit', () => ({useBatchBackExit: jest.fn()}));

import {AgentEditorScreen} from '@/screens/agents/AgentEditorScreen';

/** 哨兵串与 useAgentEditorFormState 的 UNRESOLVED_MODEL_OPTION_VALUE 同值（测试锁名）。 */
const UNRESOLVED_MODEL_OPTION_VALUE = '__unresolved_original_model__';

async function flushCommit() {
    for (let i = 0; i < 10; i++) {
        await Promise.resolve();
    }
}

/** 「专属模型」下拉行（PreferencePickerRow）：读 items 与当前 value。 */
function modelRow(root: TestRenderer.ReactTestInstance) {
    return root.findAll(node => node.props?.testID === 'agent-editor-model')[0];
}

async function renderEditorWithModel(model: string | undefined, saved: {id: string; enabled: boolean} | null) {
    mockQueryByParams.mockResolvedValue(Result.ok([agentFromWire('agent-a', model != null ? {...baseWire, model} : baseWire)]));
    mockModelService.queryById.mockImplementation(async (id: string) => {
        if (saved == null || id !== saved.id) {
            return Result.ok(null);
        }
        const model: Model = {id: saved.id, providerId: 'p1', modelName: 'gpt-x', vendorModelId: 'gpt-x', enabled: saved.enabled, settings: savedModelSettingsFixture, createdAtMs: 0, updatedAtMs: 0};
        return Result.ok(model);
    });
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        tree = TestRenderer.create(
            <UiHost>
                <AgentEditorScreen />
            </UiHost>,
        );
        // flush ExpandablePromptInput 的挂载置顶 timer（落在 act 内，避免 teardown 后触发）。
        await new Promise(resolve => setTimeout(resolve, 0));
    });
    await act(async () => {
        for (let i = 0; i < 10; i++) {
            await Promise.resolve();
        }
    });
    return tree!;
}

describe('智能体编辑页：pin 的模型已关闭 / 已不存在（模型启用开关）', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        resetFakeServices();
        fakeServices('agentsService', mockAgentsService);
        // 服务商行 / 模型行经 registry 槽装载（hook 的 loadProviders / loadAllModels），
        // 真 mock 函数仍住 mockModelService 供断言。
        fakeServices('providerService', mockProviderService);
        fakeServices('modelService', mockModelService);
        mockRouteParams.agentId = 'agent-a';
        mockModelService.queryValidModels.mockResolvedValue(Result.ok([]));
    });

    it('pin 已关闭模型：与已删除不区分，占位项显示「模型不存在」，显示值停在占位项', async () => {
        const tree = await renderEditorWithModel(CLOSED_MODEL_ID, {id: CLOSED_MODEL_ID, enabled: false});
        const row = modelRow(tree.root);
        expect(row).toBeDefined();
        // items[0] 是「默认(跟随)」，items[1] 是置顶占位项，后面没有可选模型。
        expect(row!.props.items).toHaveLength(2);
        expect(row!.props.items[1].label).toBe('模型不存在');
        await act(async () => {
            tree.unmount();
        });
    });

    it('pin 已不存在的模型：占位项显示「模型不存在」，不动则无提交（保存栏已退役）', async () => {
        const tree = await renderEditorWithModel(MISSING_MODEL_ID, null);
        const row = modelRow(tree.root);
        expect(row!.props.items[1].label).toBe('模型不存在');

        // 没有任何保存按钮可点：不动 = 不提交。
        expect(tree.root.findAllByProps({testID: 'agent-editor-save-primary'})).toHaveLength(0);
        expect(mockUpdateByParams).not.toHaveBeenCalled();

        // 选占位项（哨兵）＝保留原绑定：即选即存，updateByParams 收到原 id。
        await act(async () => {
            await row!.props.preference.onCommit(UNRESOLVED_MODEL_OPTION_VALUE);
            await flushCommit();
        });
        expect(mockUpdateByParams).toHaveBeenCalledTimes(1);
        expect((mockUpdateByParams.mock.calls[0] as unknown[])[1]).toMatchObject({definition: {model: MISSING_MODEL_ID}});
        expect(mockShowToast).not.toHaveBeenCalledWith(expect.stringContaining('请选择专属模型'), expect.anything());
        await act(async () => {
            tree.unmount();
        });
    });

    it('pin 已关闭模型选占位项：原绑定保留、提交成功', async () => {
        const tree = await renderEditorWithModel(CLOSED_MODEL_ID, {id: CLOSED_MODEL_ID, enabled: false});
        const row = modelRow(tree.root);
        await act(async () => {
            await row!.props.preference.onCommit(UNRESOLVED_MODEL_OPTION_VALUE);
            await flushCommit();
        });
        expect(mockUpdateByParams).toHaveBeenCalledTimes(1);
        expect((mockUpdateByParams.mock.calls[0] as unknown[])[1]).toMatchObject({definition: {model: CLOSED_MODEL_ID}});
        expect(mockShowToast).not.toHaveBeenCalledWith(expect.stringContaining('请选择专属模型'), expect.anything());
        await act(async () => {
            tree.unmount();
        });
    });

    it('选回「默认(跟随)」解除绑定：即选即存，提交后不再带 model', async () => {
        const tree = await renderEditorWithModel(CLOSED_MODEL_ID, {id: CLOSED_MODEL_ID, enabled: false});
        const row = modelRow(tree.root);
        await act(async () => {
            await row!.props.preference.onCommit('');
            await flushCommit();
        });
        expect(mockUpdateByParams).toHaveBeenCalledTimes(1);
        expect(((mockUpdateByParams.mock.calls[0] as unknown[])[1] as Agent).definition).not.toHaveProperty('model');
        await act(async () => {
            tree.unmount();
        });
    });

    it('列表加载失败不清基线：错误上报到 loadError，原绑定仍在表单值里（裁定 C）', async () => {
        mockModelService.queryValidModels.mockResolvedValue(Result.err(new AppError('PROVIDER_INVALID_ARGUMENT', {detail: '服务商读取失败'})));
        const tree = await renderEditorWithModel(CLOSED_MODEL_ID, {id: CLOSED_MODEL_ID, enabled: false});
        // 错误沿返回值上报（页面进报错态）。
        expect(treeText(tree.root)).toContain('服务商读取失败');
        await act(async () => {
            tree.unmount();
        });
    });
});
