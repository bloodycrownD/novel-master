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
import {Agent, AgentYamlCodec} from '@novel-master/core/model/agent';
import type {Model} from '@novel-master/core/model/provider';
import type {ModelPickerRows, ProviderListItem} from '@novel-master/core/service/provider';
import {UiHost} from './helpers/ui-test-utils';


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

// 表单链已切 registry 取件（spec §10.4）：agentsService（清单/提交/插入）、providerService（服务商行）、modelService（模型行）。
// 旧 agentRegistry（getRawWire/upsert）与 agents 槽的 assessStoredConfig/validatePromptLayout/storedConfigLabels
// 随槽退役——hook 直连核心 AgentDefinitionWire / AgentPromptLayoutValidator，生产侧无消费方。
const mockQueryByParams = jest.fn<(...args: unknown[]) => Promise<Result<Agent[], AppError>>>().mockResolvedValue(Result.ok([]));
const mockUpdateByParams = jest.fn<(...args: unknown[]) => Promise<Result<void, AppError>>>().mockResolvedValue(Result.ok(undefined));
const mockInsertAgent = jest.fn<(...args: unknown[]) => Promise<Result<void, AppError>>>().mockResolvedValue(Result.ok(undefined));
const mockAgentsService = {
    queryByParams: mockQueryByParams,
    updateByParams: mockUpdateByParams,
    insert: mockInsertAgent,
    deleteByParams: jest.fn(async () => Result.ok(undefined)),
    importYaml: jest.fn(),
    exportYaml: jest.fn(),
};
const mockQueryAllProviders = jest.fn<() => Promise<Result<ProviderListItem[], AppError>>>().mockResolvedValue(Result.ok([]));
const mockProviderService = {queryAll: mockQueryAllProviders};
const mockModelService = {
    // 模型行拼装（仅启用 + 同名查重 + label + 排序）已进核心 queryValidModels：
    // 替身直接给拼好的行（空数组即无可选模型）。
    queryValidModels: jest.fn<() => Promise<Result<unknown[], AppError>>>().mockResolvedValue(Result.ok([])),
    queryById: jest.fn<(savedModelId: string) => Promise<Result<Model | null, AppError>>>().mockResolvedValue(Result.ok(null)),
};

const TOKENS = {background: '#fff', surface: '#f8f8f8', surfaceVariant: '#eee', surfaceElevated: '#fff', text: '#111', textSecondary: '#666', textTertiary: '#999', bgSecondary: '#f5f5f5', border: '#ddd', borderLight: '#ddd', primary: '#007aff', danger: '#ff3b30', alwaysWhite: '#fff', radiusFull: 999, menuCornerRadius: 12};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));

const mockShowToast = jest.fn();

jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));

// 树内组件已切 registry 取件（spec §10.4）：Container.get 接 fake-services 槽，各 describe 的 beforeEach 里 fakeServices 逐槽填替身。
jest.mock('@/lib/container', () => ({Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)}}));

import {fakeServices, resetFakeServices} from '../test-utils/fake-services';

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

/** wire 形状落成 Agent 实体：source 为 YAML（JSON 是其超集），解码结果原样交给构造（与 agent-list-tabs 同款）。 */
function agentFromWire(id: string, wire: unknown): Agent {
    const source = JSON.stringify(wire);
    return new Agent(id, 'global', null, 0, source, AgentYamlCodec.decode(source));
}

async function renderAgentEditor() {
    mockQueryByParams.mockResolvedValue(Result.ok([agentFromWire('agent-a', validWire)]));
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
        fakeServices('agentsService', mockAgentsService);
        // 服务商行 / 模型行经 registry 槽装载（hook 的 loadProviders / loadAllModels）。
        fakeServices('providerService', mockProviderService);
        fakeServices('modelService', mockModelService);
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
        expect(mockUpdateByParams).toHaveBeenCalledTimes(1);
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
        expect(mockUpdateByParams).toHaveBeenCalledTimes(1);
        expect(findBanner(editorTree.root)).toHaveLength(0);
    });

    it('onDirtyChange 通知外层：内联键入（乐观并入）后 true、去抖提交落库后 false', async () => {
        mockQueryByParams.mockResolvedValue(Result.ok([agentFromWire('agent-a', validWire)]));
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
        expect(mockUpdateByParams).toHaveBeenCalledTimes(1);
        expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    });
});

describe('AgentEditor general 真实文件（哨兵分支退役，变更点 38）', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        resetFakeServices();
        fakeServices('agentsService', mockAgentsService);
        // 服务商行 / 模型行经 registry 槽装载（hook 的 loadProviders / loadAllModels）。
        fakeServices('providerService', mockProviderService);
        fakeServices('modelService', mockModelService);
        mockRouteParams.agentId = 'general';
        // 清空模块级回调残留（回调不走路由参数，改由 openPromptEditor 写入）。
        promptEditorOnSavedSlot.take();
    });

    it('按真实 id 走 registry 拉取：queryByParams 被调、无保存栏（改了就存）、控件可用（内容可编辑，§3.4 内容不设防）', async () => {
        mockQueryByParams.mockResolvedValue(Result.ok([agentFromWire('general', {
            schemaVersion: 1,
            name: DEFAULT_SUBAGENT_DEFINITION.name,
            prompts: {system: longSystem, persist: {}, dynamic: {}},
        })]));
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
        expect(mockQueryByParams).toHaveBeenCalledWith({layer: 'global', id: 'general'});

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
