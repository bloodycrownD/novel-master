/**
 * T-AD1（dirty 链路回归）：全屏提示词编辑保存回填后「有未保存的更改」标记
 * 随 snapshot 同帧出现；表单保存后随 savedBaseline 同帧消失。
 * R6：PromptEditor 保存不再 goBack（工作区语义：保存后停留），
 * 未保存离开（卸载/返回）不回填、不消费回调。
 * 背景是真机验收反馈：跨组件 effect 通知的标记在转场下刷新时机不可靠，
 * 修复为 AgentEditorForm 渲染期同步派生（banner 下放表单内）。
 *
 * 表单迁到 SettingsPage + 偏好行后：保存栏是 SettingsFooter（testID `agent-editor-save-primary`）；
 * 「全屏编辑」入口只在动态区的块内容上（PromptMacroTextInput 的 WebView 输入壳在测试里换成 TextInput 替身）。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Result} from '@novel-master/core/errors';
import {UiHost} from './helpers/ui-test-utils';

const mockGetRawWire = jest.fn();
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
        upsert: jest.fn().mockResolvedValue(undefined),
    },
    providers: {list: jest.fn().mockResolvedValue(Result.ok([]))},
    providerModels: {
        savedList: jest.fn().mockResolvedValue([]),
        getSavedById: jest.fn().mockResolvedValue(null),
    },
    state: {getCurrentModelId: jest.fn().mockResolvedValue(null)},
};

jest.mock('@novel-master/core', () => ({
    BuiltinTools: {register: jest.fn()},
    ToolRegistry: class {
        list() {
            return ['read'];
        }
    },
}));

const TOKENS = {background: '#fff', surface: '#f8f8f8', surfaceVariant: '#eee', surfaceElevated: '#fff', text: '#111', textSecondary: '#666', textTertiary: '#999', bgSecondary: '#f5f5f5', border: '#ddd', borderLight: '#ddd', primary: '#007aff', danger: '#ff3b30', alwaysWhite: '#fff', radiusFull: 999, menuCornerRadius: 12};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));
jest.mock('@/theme/ThemeProvider', () => ({useTheme: () => ({tokens: TOKENS})}));

const mockShowToast = jest.fn();

jest.mock('@/shell/providers/ToastHost', () => ({useToast: () => ({showToast: mockShowToast})}));
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));

// 固定引用：hook 的 useCallback 以 agents 对象为依赖，get() 每次返回新对象会无限重跑加载。
const mockAgents = {registry: mockRuntime.agentRegistry, state: mockRuntime.state, providers: mockRuntime.providers, providerModels: mockRuntime.providerModels, exportYaml: jest.fn(), importYaml: jest.fn()};

jest.mock('@/lib/service/services', () => ({Services: {get: () => ({agents: mockAgents})}}));

const mockRouteParams: {agentId?: string; title?: string; initialText?: string} = {agentId: 'agent-a'};

jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({goBack: mockGoBack, push: mockPush, addListener: jest.fn(() => () => undefined), removeListener: jest.fn()}),
    useRoute: () => ({params: mockRouteParams}),
    useIsFocused: () => true,
}));

jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

// 弹层外壳在 jest 里渲染不出内容（RN 原生 Modal），换成透传 View。
jest.mock('@/ui/dialog/AppModal', () => {
    const mockReact = require('react');
    return {AppModal: ({children, visible}: {children?: React.ReactNode; visible?: boolean}) => (visible ? mockReact.createElement('View', null, children) : null)};
});

// 动态块内容的宏输入壳是 WebView 输入框，换成记录 onChange 的 TextInput 替身。
jest.mock('@/components/agent/PromptMacroTextInput', () => {
    const mockReact = require('react');
    return {PromptMacroTextInput: (props: {value: string; onChangeText: (text: string) => void}) => mockReact.createElement('TextInput', {multiline: true, value: props.value, onChangeText: props.onChangeText})};
});

// PromptEditor 的编辑器 stub：记录 onChange 供测试驱动（forwardRef：真组件接 codeEditorRef）。
const mockEditorProps: {value: string; onChange: (text: string) => void}[] = [];

jest.mock('@/components/vfs/CodeEditorWebView', () => {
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
jest.mock('@/runtime/novel-master-context', () => ({useNovelMaster: () => ({status: 'loading', runtime: null})}));

// R5：PromptEditorScreen 预览态依赖（内部 RichDocumentWebView/core 依赖重，stub 掉）。
jest.mock('@/components/vfs/FileMarkdownPreview', () => ({FileMarkdownPreview: () => null}));

jest.mock('@/components/ui/SegmentedControl', () => ({SegmentedControl: () => null}));

jest.mock('@/navigation/HeaderContext', () => ({useHeaderContext: () => ({setStackOverride: jest.fn()}), useStackOverrideSetter: () => jest.fn()}));

import {AgentEditorScreen} from '@/screens/stack/AgentEditorScreen';
import {AgentEditorForm} from '@/components/agent/AgentEditorForm';
import {PromptEditorScreen} from '@/screens/stack/PromptEditorScreen';
import {promptEditorOnSavedSlot} from '@/components/agent/prompt-editor-callback';
import {DEFAULT_SUBAGENT_DEFINITION} from '@novel-master/core/agent';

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

/** 最外层带该 testID 且挂了按压回调的节点（保存栏主按钮）。 */
function saveButton(root: TestRenderer.ReactTestInstance) {
    const nodes = root.findAll(node => node.props?.testID === 'agent-editor-save-primary' && typeof node.props.onPress === 'function');
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0];
}

async function pressSave(root: TestRenderer.ReactTestInstance) {
    await act(async () => {
        saveButton(root).props.onPress();
        for (let i = 0; i < 6; i++) {
            await Promise.resolve();
        }
    });
}

async function renderAgentEditor() {
    mockGetRawWire.mockResolvedValue(validWire);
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
        mockEditorProps.length = 0;
        mockRouteParams.agentId = 'agent-a';
        mockRouteParams.title = undefined;
        mockRouteParams.initialText = undefined;
        // 清空模块级回调残留（回调不走路由参数，改由 openPromptEditor 写入）。
        promptEditorOnSavedSlot.take();
    });

    it('初始无标记；全屏保存回填后标记出现；表单保存后标记消失', async () => {
        const editorTree = await renderAgentEditor();

        // 初始：与已保存基线一致，无「有未保存的更改」
        expect(findBanner(editorTree.root)).toHaveLength(0);

        // 动态区块内容的常驻「全屏编辑」按钮 → push 全屏页（回调已写进模块级存取，路由参数只传可序列化字段）
        pressFullscreenButton(editorTree.root);
        expect(mockPush).toHaveBeenCalledWith('PromptEditor', expect.objectContaining({initialText: longSystem}));
        const route = mockPush.mock.calls[0]![1] as {title?: string; initialText: string};

        // 全屏页（栈顶）：改稿并保存 → 回填栈底表单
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
            promptTree.root.findByProps({testID: 'prompt-editor-save'}).props.onPress();
        });
        // 工作区语义：保存后停留在全屏页，不自动 goBack。
        expect(mockGoBack).not.toHaveBeenCalled();

        // 回填后：标记与内容同帧出现
        expect(findBanner(editorTree.root)).toHaveLength(1);

        // 表单保存成功后：标记随 savedBaseline 同帧消失
        await pressSave(editorTree.root);
        expect(mockRuntime.agentRegistry.upsert).toHaveBeenCalledTimes(1);
        expect(findBanner(editorTree.root)).toHaveLength(0);
    });

    it('全屏未保存离开（不保存直接退出）不回填，标记不出现', async () => {
        const editorTree = await renderAgentEditor();
        pressFullscreenButton(editorTree.root);
        const route = mockPush.mock.calls[0]![1] as {title?: string; initialText: string};

        mockRouteParams.initialText = route.initialText;
        let promptTree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            promptTree = TestRenderer.create(<PromptEditorScreen />);
        });
        await act(async () => {
            mockEditorProps[0]!.onChange('不会落盘的改动');
        });
        // R6：取消按钮已删（退出走返回 + 未保存拦截）；未保存直接卸载离开 = 确认离开丢弃。
        await act(async () => {
            promptTree.unmount();
        });
        expect(findBanner(editorTree.root)).toHaveLength(0);
    });

    it('onDirtyChange 通知外层（useUnsavedGuard 数据源）：内联修改后 true、保存后 false', async () => {
        mockGetRawWire.mockResolvedValue(validWire);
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

        // 驱动动态区块内容的内联输入（表单里第一个 multiline TextInput 即块内容）
        const multilineInputs = tree.root.findAllByProps({multiline: true});
        expect(multilineInputs.length).toBeGreaterThanOrEqual(1);
        await act(async () => {
            multilineInputs[0]!.props.onChangeText('内联改了一笔');
        });
        expect(onDirtyChange).toHaveBeenLastCalledWith(true);

        // 表单保存后回 false
        await pressSave(tree.root);
        expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    });
});

describe('AgentEditor general sentinel 只读表单（内置智能体详情）', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockRouteParams.agentId = 'general';
        // 清空模块级回调残留（回调不走路由参数，改由 openPromptEditor 写入）。
        promptEditorOnSavedSlot.take();
    });

    it('以出厂定义直填全禁用编辑器：只读横幅在、无保存栏、不拉 registry、不误报未保存', async () => {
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

        // 顶部只读横幅（替代原 BuiltinAgentDetail 独立卡片）。
        const readonlyBanner = root.findAll(node => typeof node.children?.[0] === 'string').filter(node => String(node.children[0]).includes('内置智能体，不可编辑'));
        expect(readonlyBanner).toHaveLength(1);

        // 不误报「有未保存的更改」（savedBaseline 恒 null + 无输入通路）。
        expect(findBanner(root)).toHaveLength(0);

        // 保存栏不渲染（readOnly 免 SettingsFooter）。
        expect(root.findAllByProps({testID: 'agent-editor-save-primary'})).toHaveLength(0);

        // sentinel 不走 registry 拉取（出厂定义直填）。
        expect(mockGetRawWire).not.toHaveBeenCalled();

        // 名称行以出厂 name 直填（草稿值）且整行禁用（readOnly 通路到达偏好行）。
        const nameRow = root.findAll(node => node.props?.testID === 'agent-editor-name')[0];
        expect(nameRow.props.preference.value).toBe(DEFAULT_SUBAGENT_DEFINITION.name);
        expect(nameRow.props.disabled).toBe(true);

        // 表单里全部带禁用态的控件都是禁用的（行、开关、块操作、全屏编辑按钮）。
        const disabledControls = root.findAll(node => node.props?.testID != null && typeof node.props.disabled === 'boolean' && typeof node.props.testID === 'string' && node.props.testID.startsWith('agent-editor-'));
        expect(disabledControls.length).toBeGreaterThan(10);
        for (const control of disabledControls) {
            expect(control.props.disabled).toBe(true);
        }
        const fullscreenBtns = root.findAllByProps({accessibilityLabel: '全屏编辑'}).filter(node => typeof node.props.onPress === 'function');
        for (const btn of fullscreenBtns) {
            expect(btn.props.disabled).toBe(true);
        }

        await act(async () => {
            tree.unmount();
        });
    });
});
