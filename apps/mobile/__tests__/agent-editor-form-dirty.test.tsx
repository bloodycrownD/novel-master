/**
 * AgentEditorForm「改了就存」（2026-12-04 去保存按钮后的回归）：
 * - 全屏提示词编辑退出（卸载）即回填并立即提交（upsert）；内联键入走 800ms 去抖
 *   自动提交；全程没有「有未保存的更改」横幅（草稿态随保存按钮退役）。
 * - onDirtyChange 数据源保留：乐观并入窗口（提交在途）内 true、提交落库回 false。
 *
 * 表单在 SettingsPage + 偏好行上：行组件不 mock；「全屏编辑」入口只在动态区的
 * 块内容上（PromptMacroTextInput 的 WebView 输入壳在测试里换成 TextInput 替身）。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Result, type AppError} from '@novel-master/core/common';
import type {AgentDefinition} from '@novel-master/core/model/agent';
import type {SavedModel} from '@novel-master/core/model/provider';
import type {ModelPickerRows, ProviderListItem} from '@novel-master/core/service/provider';
import {UiHost} from './helpers/ui-test-utils';


const mockGetRawWire = jest.fn<(agentId: string) => Promise<Result<unknown | null, AppError>>>();
const mockGoBack = jest.fn();
const mockPush = jest.fn();

const longSystem = '一\n二\n三\n四\n五\n六\n七';
// 动态区开启并带两个 text 块（core 要求动态区开启时首块 assistant、末块 user）：
// 首块内容的「全屏编辑」走 PromptEditor 全屏页。
const validWire = {
    schemaVersion: 1,
    name: '写作助手',
    prompts: {
        system: longSystem,
        persist: {},
        dynamic: {intro: {type: 'text', role: 'assistant', content: longSystem}, ask: {type: 'text', role: 'user', content: '尾块'}},
        dynamicEnabled: true,
    },
};

const mockRuntime = {
    agentRegistry: {
        getRawWire: mockGetRawWire,
        listAgentIds: jest.fn(),
        delete: jest.fn(),
        upsert: jest.fn<(agentId: string, def: AgentDefinition) => Promise<Result<void, AppError>>>().mockResolvedValue(Result.ok(undefined)),
    },
    providers: {list: jest.fn<() => Promise<Result<ProviderListItem[], AppError>>>().mockResolvedValue(Result.ok([]))},
    providerModels: {
        // 模型行拼装（仅启用 + 同名查重 + label + 排序）已进核心 modelPickerRows（R19）：
        // 替身直接给拼好的行（rows=空即无可选模型）。
        modelPickerRows: jest.fn<(params: {currentId?: string; selectedId?: string}) => Promise<Result<ModelPickerRows, AppError>>>().mockResolvedValue(Result.ok({rows: []})),
        getSavedById: jest.fn<(savedModelId: string) => Promise<Result<SavedModel | null, AppError>>>().mockResolvedValue(Result.ok(null)),
    },
    state: {getCurrentModelId: jest.fn<() => Promise<Result<string | undefined, AppError>>>().mockResolvedValue(Result.ok(undefined))},
};

const TOKENS = {background: '#fff', surface: '#f8f8f8', surfaceVariant: '#eee', surfaceElevated: '#fff', text: '#111', textSecondary: '#666', textTertiary: '#999', bgSecondary: '#f5f5f5', border: '#ddd', borderLight: '#ddd', primary: '#007aff', danger: '#ff3b30', alwaysWhite: '#fff', radiusFull: 999, menuCornerRadius: 12};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));

const mockShowToast = jest.fn();

jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));

// 固定引用：hook 的 useCallback 以 agents 对象为依赖，get() 每次返回新对象会无限重跑加载。
// assessStoredConfig 委托核心真源（AgentDefinitionWire，经 shim 直连）——表单链要拿
// 解码后的完整定义（动态块内容进全屏编辑初始文本），共享同向甄别桩给的是空 prompts。
const mockAgents = {
    registry: mockRuntime.agentRegistry,
    state: mockRuntime.state,
    providers: mockRuntime.providers,
    providerModels: mockRuntime.providerModels,
    exportYaml: jest.fn(),
    importYaml: jest.fn(),
    assessStoredConfig: (raw: unknown) => AgentDefinitionWire.resolveFromStorage(raw),
    storedConfigLabels: fakeStoredConfigLabels,
    validatePromptLayout: (layout: Parameters<typeof AgentPromptLayoutValidator.validate>[0]) => AgentPromptLayoutValidator.validate(layout),
};

// 树内组件已切 registry 取件（spec §10.4）：Container.get 接 fake-services 槽，各 describe 的 beforeEach 里 fakeServices('agents', …) 填替身。
jest.mock('@/lib/container', () => ({Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)}}));

import {fakeServices, resetFakeServices} from '../test-utils/fake-services';
import {fakeStoredConfigLabels} from '../test-utils/agents-fakes';
import {AgentDefinitionWire, AgentPromptLayoutValidator} from '../test-utils/core-shim';

const mockRouteParams: {agentId?: string; title?: string; initialText?: string} = {agentId: 'agent-a'};

jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({goBack: mockGoBack, push: mockPush, addListener: jest.fn(() => () => undefined), removeListener: jest.fn()}),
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

// PromptEditor 的编辑器 stub：记录 onChange 供测试驱动（forwardRef：真组件接 codeEditorRef）。
const mockEditorProps: {value: string; onChange: (text: string) => void}[] = [];

jest.mock('@/ui/webview-host/code-editor/CodeEditorWebView', () => {
    const mockReact = require('react');
    return {
        CodeEditorWebView: mockReact.forwardRef(function CodeEditorWebViewStub(props: {value: string; onChange: (t: string) => void}, _ref: unknown) {
            mockEditorProps[0] = props;
            return null;
        }),
    };
});

// PromptEditorScreen 的选择器可用判据走 useNovelMaster（composer 变体专用；
// 本文件只测 form 变体，stub 成「runtime 未就绪」即可——选择器静默降级）。
jest.mock('@/components/app/novel-master-context', () => ({useNovelMaster: () => ({status: 'loading', runtime: null})}));

// R5：PromptEditorScreen 预览态依赖（内部 RichDocumentWebView/core 依赖重，stub 掉）。
jest.mock('@/components/vfs/FileMarkdownPreview', () => ({FileMarkdownPreview: () => null}));

jest.mock('@/ui/segmented-control/SegmentedControl', () => ({SegmentedControl: () => null}));

jest.mock('@/components/context/HeaderContext', () => ({useHeaderContext: () => ({setStackOverride: jest.fn()}), useStackOverrideSetter: () => jest.fn()}));

import {AgentEditorScreen} from '@/screens/agents/AgentEditorScreen';
import {AgentEditorForm} from '@/components/agents/AgentEditorForm';
import {PromptEditorScreen} from '@/screens/chat/PromptEditorScreen';
import {promptEditorOnSavedSlot} from '@/lib/hooks/prompt/prompt-editor-callback';
import {DEFAULT_SUBAGENT_DEFINITION} from '@novel-master/core/model/agent';

function findBanner(root: TestRenderer.ReactTestInstance) {
    return root.findAll(node => typeof node.children?.[0] === 'string').filter(node => String(node.children[0]).includes('有未保存的更改'));
}

function pressFullscreenButton(root: TestRenderer.ReactTestInstance) {
    // accessibilityLabel 在 RN preset 会传播到多层节点，取带 onPress 的那层。
    const buttons = root.findAllByProps({accessibilityLabel: '全屏编辑'});
    const button = buttons.find(node => typeof node.props.onPress === 'function');
    expect(button).toBeDefined();
    act(() => {
        button!.props.onPress();
    });
}

async function renderAgentEditor() {
    mockGetRawWire.mockResolvedValue(Result.ok(validWire));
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

describe('AgentEditor dirty 链路（T-AD1）', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        resetFakeServices();
        fakeServices('agents', mockAgents);
        // 表单模型行经 Container.get('providers').providerModels 装载（loadAllSavedModels）。
        fakeServices('providers', {providerModels: mockRuntime.providerModels});
        mockEditorProps.length = 0;
        mockRouteParams.agentId = 'agent-a';
        mockRouteParams.title = undefined;
        mockRouteParams.initialText = undefined;
        // 清空模块级回调残留（回调不走路由参数，改由 openPromptEditor 写入）。
        promptEditorOnSavedSlot.take();
    });

    it('初始无标记；全屏编辑退出即回填并提交（upsert）；全程无「有未保存的更改」横幅', async () => {
        const editorTree = await renderAgentEditor();

        // 初始：与已落库状态一致，无「有未保存的更改」
        expect(findBanner(editorTree.root)).toHaveLength(0);

        // 动态区块内容的常驻「全屏编辑」按钮 → push 全屏页（回调已写进模块级存取，路由参数只传可序列化字段）
        pressFullscreenButton(editorTree.root);
        expect(mockPush).toHaveBeenCalledWith('PromptEditor', expect.objectContaining({initialText: longSystem}));
        const route = mockPush.mock.calls[0]![1] as {title?: string; initialText: string};

        // 全屏页（栈顶）：改稿后退出（卸载）→ 回填并立即提交（没有保存按钮可点）。
        mockRouteParams.initialText = route.initialText;
        let promptTree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            promptTree = TestRenderer.create(<PromptEditorScreen />);
        });
        const edited = '改后的长内容\n2\n3\n4\n5\n6';
        await act(async () => {
            mockEditorProps[0]!.onChange(edited);
        });
        await act(async () => {
            promptTree.unmount();
            for (let i = 0; i < 6; i++) {
                await Promise.resolve();
            }
        });
        expect(mockRuntime.agentRegistry.upsert).toHaveBeenCalledTimes(1);
        // 提交落库后基线推进：仍然没有「有未保存的更改」横幅。
        expect(findBanner(editorTree.root)).toHaveLength(0);
    });

    it('全屏未保存离开（卸载）同样回填并提交——两变体同口径「退出即回填」', async () => {
        const editorTree = await renderAgentEditor();
        pressFullscreenButton(editorTree.root);
        const route = mockPush.mock.calls[0]![1] as {title?: string; initialText: string};

        mockRouteParams.initialText = route.initialText;
        let promptTree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            promptTree = TestRenderer.create(<PromptEditorScreen />);
        });
        await act(async () => {
            mockEditorProps[0]!.onChange('退出即提交的改动');
        });
        await act(async () => {
            promptTree.unmount();
            for (let i = 0; i < 6; i++) {
                await Promise.resolve();
            }
        });
        expect(mockRuntime.agentRegistry.upsert).toHaveBeenCalledTimes(1);
        expect(findBanner(editorTree.root)).toHaveLength(0);
    });

    it('onDirtyChange 通知外层：内联键入（乐观并入）后 true、去抖提交落库后 false', async () => {
        mockGetRawWire.mockResolvedValue(Result.ok(validWire));
        const onDirtyChange = jest.fn();
        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(
                <UiHost>
                    <AgentEditorForm agentId="agent-a" onDirtyChange={onDirtyChange} />
                </UiHost>,
            );
            await new Promise(resolve => setTimeout(resolve, 0));
        });
        await act(async () => {
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        });
        expect(onDirtyChange).toHaveBeenLastCalledWith(false);

        // 驱动动态区块内容的内联输入（表单里第一个 multiline TextInput 即块内容；
        // 长文本盒行关着的 TextInputDialog 复合实例同样带 multiline prop，挑挂了 onChangeText 的才是真输入框）
        const multilineInputs = tree.root.findAllByProps({multiline: true}).filter(node => typeof node.props.onChangeText === 'function');
        expect(multilineInputs.length).toBeGreaterThanOrEqual(1);
        await act(async () => {
            multilineInputs[0]!.props.onChangeText('内联改了一笔');
        });
        // 乐观并入窗口：提交在途（去抖未到），dirty 为 true。
        expect(onDirtyChange).toHaveBeenLastCalledWith(true);

        // 800ms 去抖提交落库：基线推进，dirty 回 false。
        await act(async () => {
            await new Promise(resolve => setTimeout(resolve, 950));
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        });
        expect(mockRuntime.agentRegistry.upsert).toHaveBeenCalledTimes(1);
        expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    });
});

describe('AgentEditor general 真实文件（哨兵分支退役，变更点 38）', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        resetFakeServices();
        fakeServices('agents', mockAgents);
        // 表单模型行经 Container.get('providers').providerModels 装载（loadAllSavedModels）。
        fakeServices('providers', {providerModels: mockRuntime.providerModels});
        mockRouteParams.agentId = 'general';
        // 清空模块级回调残留（回调不走路由参数，改由 openPromptEditor 写入）。
        promptEditorOnSavedSlot.take();
    });

    it('按真实 id 走 registry 拉取：getRawWire 被调、无保存栏（改了就存）、控件可用（内容可编辑，§3.4 内容不设防）', async () => {
        mockGetRawWire.mockResolvedValue(Result.ok({
            schemaVersion: 1,
            name: DEFAULT_SUBAGENT_DEFINITION.name,
            prompts: {system: longSystem, persist: {}, dynamic: {}},
        }));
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
        const root = tree.root;

        // 无只读横幅（哨兵分支已删，general 与普通智能体同一条拉取链）。
        const readonlyBanner = root.findAll(node => typeof node.children?.[0] === 'string').filter(node => String(node.children[0]).includes('内置智能体，不可编辑'));
        expect(readonlyBanner).toHaveLength(0);

        // 走 registry 拉取（不再以出厂定义直填）。
        expect(mockGetRawWire).toHaveBeenCalledWith('general');

        // 保存栏已随「改了就存」退役：页面上没有任何保存按钮。
        expect(root.findAllByProps({testID: 'agent-editor-save-primary'}).length).toBe(0);

        // 名称行以真实文件内容直填且可用（commit 行）。
        const nameRow = root.findAll(node => node.props?.testID === 'agent-editor-name')[0];
        expect(nameRow.props.preference.value).toBe(DEFAULT_SUBAGENT_DEFINITION.name);
        expect(nameRow.props.disabled).toBe(false);

        await act(async () => {
            tree.unmount();
        });
    });
});
