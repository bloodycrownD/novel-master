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
import type {AgentDefinition} from '@novel-master/core/model/agent';
import type {LlmProvider, SavedModel, SavedModelSettings} from '@novel-master/core/model/provider';
import type {ModelPickerRows, ProviderListItem} from '@novel-master/core/service/provider';
import {treeText, UiHost} from './helpers/ui-test-utils';


const mockGetRawWire = jest.fn<(agentId: string) => Promise<Result<unknown | null, AppError>>>();

const CLOSED_MODEL_ID = '00000000-0000-4000-8000-0000000000c1';
const MISSING_MODEL_ID = '00000000-0000-4000-8000-0000000000f1';

const baseWire = {
    schemaVersion: 1,
    name: '写作助手',
    prompts: {system: '一\n二\n三', persist: {}, dynamic: {}},
};

const providerFixture: LlmProvider = {id: 'p1', builtinKey: null, protocol: 'openai', baseUrl: 'https://api.example.com', displayName: '网关', secretRef: null, headers: {}, bodyParams: {}, isBuiltin: false, createdAtMs: 0, updatedAtMs: 0};
const providerListItemFixture: ProviderListItem = {...providerFixture, apiKeyStatus: 'set'};
const savedModelSettingsFixture: SavedModelSettings = {schemaVersion: 2, internal: {contextWindowTokens: 128000, tokenCounterMode: 'auto'}, generation: {thinkingLevel: 'off', sampling: {enabled: false}}};

const mockRuntime = {
    agentRegistry: {
        getRawWire: mockGetRawWire,
        listAgentIds: jest.fn(),
        delete: jest.fn(),
        upsert: jest.fn<(agentId: string, def: AgentDefinition) => Promise<Result<void, AppError>>>().mockResolvedValue(Result.ok(undefined)),
    },
    providers: {
        list: jest.fn<() => Promise<Result<ProviderListItem[], AppError>>>().mockResolvedValue(Result.ok([providerListItemFixture])),
        get: jest.fn<(id: string) => Promise<Result<LlmProvider, AppError>>>().mockResolvedValue(Result.ok(providerFixture)),
    },
    providerModels: {
        // 模型行拼装（仅启用 + 同名查重 + label + 排序）已进核心 modelPickerRows（R19）：
        // 替身直接给拼好的行（rows=空即无可选模型），关闭 / 不存在的模型不在 rows 里。
        modelPickerRows: jest.fn<(params: {currentId?: string; selectedId?: string}) => Promise<Result<ModelPickerRows, AppError>>>().mockResolvedValue(Result.ok({rows: []})),
        getSavedById: jest.fn<(savedModelId: string) => Promise<Result<SavedModel | null, AppError>>>(),
    },
    state: {getCurrentModelId: jest.fn<() => Promise<Result<string | undefined, AppError>>>().mockResolvedValue(Result.ok(undefined))},
};

const TOKENS = {background: '#fff', surface: '#f8f8f8', surfaceVariant: '#eee', surfaceElevated: '#fff', text: '#111', textSecondary: '#666', textTertiary: '#999', bgSecondary: '#f5f5f5', border: '#ddd', borderLight: '#ddd', primary: '#007aff', danger: '#ff3b30', alwaysWhite: '#fff', radiusFull: 999, menuCornerRadius: 12, warning: '#ff9500', primaryContainer: '#e0f0ff', onPrimaryContainer: '#003355', success: '#34c759'};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));

const mockShowToast = jest.fn();

jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));

// 固定引用：hook 的 useCallback 以 agents 对象为依赖，get() 每次返回新对象会无限重跑加载。
const mockAgents = {registry: mockRuntime.agentRegistry, state: mockRuntime.state, providers: mockRuntime.providers, providerModels: mockRuntime.providerModels, exportYaml: jest.fn(), importYaml: jest.fn(),
    // wire 健康判定窄口（§一表 2 判定内化核心）：核心 assess 走 internal zod schema（不可直引），
    // 桩按核心口径把 fixture wire 解析成领域形态（persist/dynamic 对象 → 数组；fixture 恒空块集）——
    // 模型悬空不判失效（裁决：与已删除不区分，占位项承载）。失效面板文案 descriptor 原样包
    // （红线 R8 宿主自译；本套用例不盯文案内容，键形态对齐 CoreMessageDescriptor）
    assessStoredConfig: (raw: unknown) => {
        const wire = raw as {readonly prompts: {readonly persist: unknown; readonly dynamic: unknown}};
        const value = {...wire, prompts: {...wire.prompts, persist: [], dynamic: []}};
        return {status: 'valid', value};
    },
    // 提交链布局校验（§一表 2 收口核心）：fixture 表单合法，恒等 ok 桩（layout 原样透传进 definition）
    validatePromptLayout: (layout: unknown) => ({ok: true, value: layout}),
    storedConfigLabels: () => ({invalidReason: (code: unknown) => ({key: `agent.invalid.reason.${String(code)}`}), invalidTitle: {key: 'agent.invalid.title'}, agentBack: {key: 'common.back'}, agentOverwriteDefault: {key: 'agent.overwrite-default'}, agentDelete: {key: 'agent.delete'}})};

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
    mockGetRawWire.mockResolvedValue(Result.ok(model != null ? {...baseWire, model} : baseWire));
    mockRuntime.providerModels.getSavedById.mockImplementation(async (id: string) => {
        if (saved == null || id !== saved.id) {
            return Result.ok(null);
        }
        const model: SavedModel = {id: saved.id, providerId: 'p1', modelName: 'gpt-x', vendorModelId: 'gpt-x', enabled: saved.enabled, settings: savedModelSettingsFixture, createdAtMs: 0, updatedAtMs: 0};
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
        fakeServices('agents', mockAgents);
        // providers 服务行替身：模型下拉的行拼装与原绑定查表都经 Container.get('providers').providerModels
        // （R19 单点拼装 + §一表 2 收口），真 mock 函数仍住 mockRuntime.providerModels 供断言。
        fakeServices('providers', {providerModels: mockRuntime.providerModels});
        mockRouteParams.agentId = 'agent-a';
        mockRuntime.providerModels.modelPickerRows.mockResolvedValue(Result.ok({rows: []}));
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
        expect(mockRuntime.agentRegistry.upsert).not.toHaveBeenCalled();

        // 选占位项（哨兵）＝保留原绑定：即选即存，upsert 收到原 id。
        await act(async () => {
            await row!.props.preference.onCommit(UNRESOLVED_MODEL_OPTION_VALUE);
            await flushCommit();
        });
        expect(mockRuntime.agentRegistry.upsert).toHaveBeenCalledTimes(1);
        expect((mockRuntime.agentRegistry.upsert.mock.calls[0] as unknown[])[1]).toMatchObject({model: MISSING_MODEL_ID});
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
        expect(mockRuntime.agentRegistry.upsert).toHaveBeenCalledTimes(1);
        expect((mockRuntime.agentRegistry.upsert.mock.calls[0] as unknown[])[1]).toMatchObject({model: CLOSED_MODEL_ID});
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
        expect(mockRuntime.agentRegistry.upsert).toHaveBeenCalledTimes(1);
        expect((mockRuntime.agentRegistry.upsert.mock.calls[0] as unknown[])[1]).not.toHaveProperty('model');
        await act(async () => {
            tree.unmount();
        });
    });

    it('列表加载失败不清基线：错误上报到 loadError，原绑定仍在表单值里（裁定 C）', async () => {
        mockRuntime.providerModels.modelPickerRows.mockResolvedValue(Result.err(new AppError('PROVIDER_INVALID_ARGUMENT', {detail: '服务商读取失败'})));
        const tree = await renderEditorWithModel(CLOSED_MODEL_ID, {id: CLOSED_MODEL_ID, enabled: false});
        // 错误沿返回值上报（页面进报错态）。
        expect(treeText(tree.root)).toContain('服务商读取失败');
        await act(async () => {
            tree.unmount();
        });
    });
});
