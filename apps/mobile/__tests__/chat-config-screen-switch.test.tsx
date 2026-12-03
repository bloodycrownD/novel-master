/**
 * ChatConfigScreen 偏好开关持久化失败回滚（cr-fix-spec b2/B-3）：
 * 四个偏好开关（父会话流式 / 子会话流式 / 思考提示词 / 富文本消息）写入 reject 时
 * toast「保存失败」并把开关回滚到原值（实现选了「乐观更新 + 失败回滚」）。
 *
 * 另含消息通知开关回调与权限行三态的屏幕侧断言（cr-fix-spec ui/G-1，
 * 补 resident-keepalive spec T-K10 的 blocking 测试债）。
 *
 * 照 fetch-models-sheet.test.tsx 的 TestRenderer 直测风格。页面用 ui/preference-row 的行拼成，
 * 不 mock 行组件：开关状态取行内开关（`${testID}-switch`）的 accessibilityState.checked，
 * 点整行（行的 onPress）即切换——与真实交互一致。
 */
import React from 'react';
import {Platform} from 'react-native';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#fff',
            surface: '#f8f8f8',
            text: '#111',
            textSecondary: '#666',
            textTertiary: '#999',
            border: '#ccc',
            borderLight: '#ddd',
            primary: '#007aff',
            danger: '#f00',
            alwaysWhite: '#fff',
            radiusFull: 999,
        },
        seedColor: '#007AFF',
        manualMode: 'light',
        followSystem: false,
        setFollowSystem: (...args: unknown[]) => mockSetFollowSystem(...args),
        setMode: async () => ({ok: true, value: undefined}),
        previewSeedColor: jest.fn(),
        persistSeedColor: jest.fn(),
        clearSeedColor: jest.fn(),
    }),
}));

const mockSetFollowSystem = jest.fn();
const mockNavigate = jest.fn();
const mockShowToast = jest.fn();

jest.mock('@react-navigation/native', () => {
    const mockReact = require('react');
    return {
        // 挂载时执行一次，对齐真实 focus 语义（每渲染都跑会触发 refresh 无限循环）
        useFocusEffect: (cb: () => void | (() => void)) => {
            mockReact.useEffect(cb, []);
        },
        // ChatConfigScreen 经通知模块间接引入 navigation-container-ref 的
        // 模块级调用，mock 需提供该工厂防 suite 装载失败。
        createNavigationContainerRef: () => ({}),
        useNavigation: () => ({navigate: mockNavigate}),
    };
});

// 行组件（ui/preference-row）的提示通道与页面用的是同一个 ToastHost；这里直接给同一个 mock。
jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

// SettingsPage 读底部安全区给滚动留白；测试里没有 SafeAreaProvider，给固定 insets。
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

jest.mock('@/shell/providers/ToastHost', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

const mockGetLlmStreamEnabled = jest.fn();
const mockSetLlmStreamEnabled = jest.fn();
const mockGetSubagentStreamEnabled = jest.fn();
const mockSetSubagentStreamEnabled = jest.fn();
const mockGetThinkingContextEnabled = jest.fn();
const mockSetThinkingContextEnabled = jest.fn();
const mockGetConditions = jest.fn();
const mockSetConditions = jest.fn();

const mockRuntime = {
    preferences: {
        getLlmStreamEnabled: mockGetLlmStreamEnabled,
        setLlmStreamEnabled: mockSetLlmStreamEnabled,
        getSubagentStreamEnabled: mockGetSubagentStreamEnabled,
        setSubagentStreamEnabled: mockSetSubagentStreamEnabled,
        getThinkingContextEnabled: mockGetThinkingContextEnabled,
        setThinkingContextEnabled: mockSetThinkingContextEnabled,
    },
    compactionConditions: {
        getConditions: mockGetConditions,
        setConditions: mockSetConditions,
    },
};

jest.mock('@/hooks/useRuntime', () => ({
    useRuntime: () => mockRuntime,
}));

const mockReadBoolPref = jest.fn();
const mockWriteBoolPref = jest.fn();
const mockAppUi = {get: jest.fn(), set: jest.fn()};

// 富文本 / 消息通知两个布尔开关都经 app-ui-pref-io 的通用读写口。
jest.mock('@/lib/repository/impl/ui-pref.repository', () => ({
    UiPrefRepository: {
        readBoolPref: (...args: unknown[]) => mockReadBoolPref(...args),
        writeBoolPref: (...args: unknown[]) => mockWriteBoolPref(...args),
    },
}));

// 聊天配置经注册表取：core 偏好 / 压缩条件用 mock，富文本 / 消息通知走真实服务 + 上面被 mock 的仓储。
jest.mock('@/lib/service/services', () => ({
    Services: {
        // 取用 时才建服务：jest.mock 工厂在 import 阶段执行，早于上面几个 mock 常量的初始化。
        get: () => ({
            chatConfig: jest.requireActual('@/lib/service/chat-config/chat-config.service').createChatConfigService({preferences: mockRuntime.preferences, compaction: mockRuntime.compactionConditions, store: mockAppUi}),
            // 消息通知开关的权限 / 常驻服务副作用（平台门禁在模块内部，屏幕侧只断言调用接线）。
            notifications: {setResidentEnabled: mockSetKeepAliveResidentEnabled, ensurePermission: mockEnsureAgentNotificationPermission, getPermissionStatus: mockGetAgentNotificationPermissionStatus, requestPermissionManually: mockRequestAgentNotificationPermissionManually},
        }),
    },
}));

const mockSetKeepAliveResidentEnabled = jest.fn();
const mockEnsureAgentNotificationPermission = jest.fn();
const mockGetAgentNotificationPermissionStatus = jest.fn();
const mockRequestAgentNotificationPermissionManually = jest.fn();

jest.mock('@/runtime/novel-master-context', () => ({
    useNovelMaster: () => ({appUi: mockAppUi, status: 'ready'}),
}));

import {ChatConfigScreen} from '@/screens/stack/ChatConfigScreen';
import {APP_UI_KEY_MESSAGE_NOTIFICATION} from '@/lib/repository/app-ui-keys';
import {coreT} from '@/i18n/core';
import {UiHost} from './helpers/ui-test-utils';

// 行的 testID（与页面一致）；断言按 testID 找行与行内开关。
const ROW = {
    streamParent: 'chat-config-stream-parent',
    streamSub: 'chat-config-stream-sub',
    thinkingPrompt: 'chat-config-thinking-prompt',
    richText: 'chat-config-rich-text',
    notifications: 'chat-config-notifications',
    notificationPermission: 'chat-config-notification-permission',
    themeSeed: 'chat-config-theme-seed',
    followSystem: 'chat-config-follow-system',
    compactionEnabled: 'chat-config-compaction-enabled',
} as const;

// 新文案键在 catalog 生成前原样回显 key，两种形态下都按 translator 的实际输出取标签。
const THEME_SEED_LABEL = coreT({key: "ui.chat_config.theme_seed"});

/** 递归收集渲染树里全部展示文本（避开 toJSON 的循环引用）。 */
function treeText(
    node: TestRenderer.ReactTestInstance | string | number,
): string {
    if (node == null) {
        return '';
    }
    if (typeof node === 'string' || typeof node === 'number') {
        return String(node);
    }
    let out = '';
    for (const child of node.children) {
        out += treeText(child);
    }
    return out;
}

function json(renderer: TestRenderer.ReactTestRenderer) {
    return treeText(renderer.root);
}

/** 取可点行：最外层带该 testID 且挂了 onPress 的节点（行组件实例，props 里有 value / onPress）。 */
function findRow(
    root: TestRenderer.ReactTestInstance,
    testID: string,
): TestRenderer.ReactTestInstance {
    const nodes = root.findAll(
        n => n.props && n.props.testID === testID && typeof n.props.onPress === 'function',
    );
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0];
}

/** 开关行右侧开关的当前显示值（乐观更新期间先于持久化结果翻转）。 */
function switchOn(
    root: TestRenderer.ReactTestInstance,
    testID: string,
): boolean {
    const nodes = root.findAll(
        n => n.props && n.props.testID === `${testID}-switch` && n.props.accessibilityState != null,
    );
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0].props.accessibilityState.checked as boolean;
}

function expectSwitch(
    renderer: TestRenderer.ReactTestRenderer,
    testID: string,
    expected: boolean,
) {
    expect(switchOn(renderer.root, testID)).toBe(expected);
}

/** 覆盖 Platform.OS 为指定平台；getter 描述符兼容 RN jest-preset 实现。 */
function setPlatform(os: 'android' | 'ios') {
    Object.defineProperty(Platform, 'OS', {
        configurable: true,
        get: () => os,
    });
}

async function renderScreen() {
    let renderer: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(
            <UiHost>
                <ChatConfigScreen />
            </UiHost>,
        );
    });
    return {renderer: renderer!};
}

/** 同步点一下开关行（只 flush 渲染，不等持久化 promise），便于断言乐观翻转的中间态。 */
function toggleSwitchSync(root: TestRenderer.ReactTestInstance, testID: string) {
    act(() => {
        findRow(root, testID).props.onPress();
    });
}

/** 等持久化 promise 落定（reject 后的回滚也在此生效）。 */
async function flushPersist() {
    await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
    });
}

/** 点一下开关行并等持久化 promise 落定（不断言中间态的用例用这个）。 */
async function toggleSwitchAsync(
    root: TestRenderer.ReactTestInstance,
    testID: string,
) {
    toggleSwitchSync(root, testID);
    await flushPersist();
}

describe('ChatConfigScreen 开关持久化失败回滚', () => {
    beforeEach(() => {
        mockShowToast.mockReset();
        mockGetLlmStreamEnabled.mockReset().mockResolvedValue({ok: true, value: false});
        mockSetLlmStreamEnabled.mockReset().mockResolvedValue(undefined);
        // 子会话流式偏好默认开（chat.subagentStream 未设时 true），get 默认 resolve true。
        mockGetSubagentStreamEnabled.mockReset().mockResolvedValue({ok: true, value: true});
        mockSetSubagentStreamEnabled.mockReset().mockResolvedValue(undefined);
        mockGetThinkingContextEnabled.mockReset().mockResolvedValue({ok: true, value: false});
        mockSetThinkingContextEnabled.mockReset().mockResolvedValue(undefined);
        mockGetConditions.mockReset().mockResolvedValue({ok: true, value: {
            schemaVersion: 4,
            enabled: false,
            tokenRatio: 0.8,
            hideStartDepth: 6,
        }});
        mockSetConditions.mockReset().mockResolvedValue(undefined);
        mockReadBoolPref.mockReset().mockResolvedValue(false);
        mockWriteBoolPref.mockReset().mockResolvedValue({ok: true, value: undefined});
        mockSetFollowSystem.mockReset().mockResolvedValue({ok: true, value: undefined});
        mockNavigate.mockReset();
    });

    it('B-3: 父会话流式写入失败回滚并 toast', async () => {
        mockSetLlmStreamEnabled.mockRejectedValueOnce(new Error('盘炸了'));
        const {renderer} = await renderScreen();
        expectSwitch(renderer, ROW.streamParent, false);

        toggleSwitchSync(renderer.root, ROW.streamParent);
        expectSwitch(renderer, ROW.streamParent, true);

        // reject 落定后回滚到原值
        await flushPersist();
        expectSwitch(renderer, ROW.streamParent, false);
        expect(mockShowToast).toHaveBeenCalledWith('保存失败：盘炸了');
    });

    it('B-3: 思考提示词写入失败回滚并 toast', async () => {
        mockSetThinkingContextEnabled.mockRejectedValueOnce(new Error('盘炸了'));
        const {renderer} = await renderScreen();

        await toggleSwitchAsync(renderer.root, ROW.thinkingPrompt);
        expectSwitch(renderer, ROW.thinkingPrompt, false);
        expect(mockShowToast).toHaveBeenCalledWith('保存失败：盘炸了');
    });

    it('B-3: 富文本消息写入失败回滚并 toast', async () => {
        mockWriteBoolPref.mockResolvedValueOnce({ok: false, error: new Error('盘炸了')});
        const {renderer} = await renderScreen();

        await toggleSwitchAsync(renderer.root, ROW.richText);
        expectSwitch(renderer, ROW.richText, false);
        expect(mockShowToast).toHaveBeenCalledWith('保存失败：盘炸了');
    });

    it('T-M1: 子会话流式写入失败回滚并 toast', async () => {
        mockSetSubagentStreamEnabled.mockRejectedValueOnce(new Error('盘炸了'));
        const {renderer} = await renderScreen();
        expectSwitch(renderer, ROW.streamSub, true);

        toggleSwitchSync(renderer.root, ROW.streamSub);
        expectSwitch(renderer, ROW.streamSub, false);

        // reject 落定后回滚到原值
        await flushPersist();
        expectSwitch(renderer, ROW.streamSub, true);
        expect(mockShowToast).toHaveBeenCalledWith('保存失败：盘炸了');
    });

    it('T-M1: 子会话流式写入成功保持新值且不 toast', async () => {
        const {renderer} = await renderScreen();
        expectSwitch(renderer, ROW.streamSub, true);

        toggleSwitchSync(renderer.root, ROW.streamSub);
        await flushPersist();
        expectSwitch(renderer, ROW.streamSub, false);
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('B-3: 写入成功保持新值且不 toast', async () => {
        const {renderer} = await renderScreen();
        expectSwitch(renderer, ROW.streamParent, false);

        toggleSwitchSync(renderer.root, ROW.streamParent);
        await flushPersist();
        expectSwitch(renderer, ROW.streamParent, true);
        expect(mockShowToast).not.toHaveBeenCalled();
    });
});

// ── 消息通知开关回调与权限行（cr-fix-spec ui/G-1，T-K10 屏幕侧）──────────

describe('ChatConfigScreen 消息通知开关与权限行（ui/G-1）', () => {
    beforeEach(() => {
        mockShowToast.mockReset();
        mockGetLlmStreamEnabled.mockReset().mockResolvedValue({ok: true, value: false});
        mockSetLlmStreamEnabled.mockReset().mockResolvedValue(undefined);
        // 子会话流式偏好默认开（chat.subagentStream 未设时 true），get 默认 resolve true。
        mockGetSubagentStreamEnabled.mockReset().mockResolvedValue({ok: true, value: true});
        mockSetSubagentStreamEnabled.mockReset().mockResolvedValue(undefined);
        mockGetThinkingContextEnabled.mockReset().mockResolvedValue({ok: true, value: false});
        mockSetThinkingContextEnabled.mockReset().mockResolvedValue(undefined);
        mockGetConditions.mockReset().mockResolvedValue({ok: true, value: {
            schemaVersion: 4,
            enabled: false,
            tokenRatio: 0.8,
            hideStartDepth: 6,
        }});
        mockReadBoolPref.mockReset().mockResolvedValue(false);
        mockWriteBoolPref.mockReset().mockResolvedValue({ok: true, value: undefined});
        mockSetConditions.mockReset().mockResolvedValue(undefined);
        mockReadBoolPref.mockReset().mockResolvedValue(false);
        mockWriteBoolPref.mockReset().mockResolvedValue({ok: true, value: undefined});
        mockSetKeepAliveResidentEnabled.mockReset().mockResolvedValue(undefined);
        mockEnsureAgentNotificationPermission.mockReset().mockResolvedValue(true);
        mockGetAgentNotificationPermissionStatus
            .mockReset()
            .mockResolvedValue('authorized');
        mockRequestAgentNotificationPermissionManually
            .mockReset()
            .mockResolvedValue('authorized');
        // RN jest-preset 默认 ios；权限行相关用例自行切 android。
        setPlatform('ios');
    });

    it('T-K10: 开关开 persist 成功 → AgentFinishedNotification.setResidentEnabled(true) 被调且不回滚；关→开附带 ensureAgentNotificationPermission', async () => {
        // 开关行为与平台无关（resident 的平台门禁在服务内部，已 mock）。
        const {renderer} = await renderScreen();
        expectSwitch(renderer, ROW.notifications, false);

        // 关 → 开：存储先持久化成功，通知模块副作用照常接线
        await toggleSwitchAsync(renderer.root, ROW.notifications);
        expect(mockWriteBoolPref).toHaveBeenCalledWith(
            mockAppUi,
            APP_UI_KEY_MESSAGE_NOTIFICATION,
            true,
        );
        expect(mockSetKeepAliveResidentEnabled).toHaveBeenCalledWith(true);
        // persist 成功不回滚：开关保持新值
        expectSwitch(renderer, ROW.notifications, true);
        // 关→开附带权限申请（拒绝过一次后不再自动弹的入口前移）
        expect(mockEnsureAgentNotificationPermission).toHaveBeenCalledTimes(1);

        // 开 → 关：不再附带权限申请，常驻开关同步关
        await toggleSwitchAsync(renderer.root, ROW.notifications);
        expect(mockSetKeepAliveResidentEnabled).toHaveBeenLastCalledWith(false);
        expect(mockEnsureAgentNotificationPermission).toHaveBeenCalledTimes(1);
        expectSwitch(renderer, ROW.notifications, false);
    });

    it('T-K10: 权限行 authorized / denied / checking 三态文案', async () => {
        setPlatform('android');
        // 同一用例内三段挂载/卸载，每段照 renderScreen 的 act 包裹（create 与
        // 挂载期 refresh 链都在 act 内落定，避免 act 外 setState 告警）。
        const renderOnce = async () => {
            let renderer!: TestRenderer.ReactTestRenderer;
            await act(async () => {
                renderer = TestRenderer.create(
                    <UiHost>
                        <ChatConfigScreen />
                    </UiHost>,
                );
            });
            return renderer;
        };

        mockGetAgentNotificationPermissionStatus.mockResolvedValue('authorized');
        let renderer = await renderOnce();
        expect(findRow(renderer.root, ROW.notificationPermission).props.value).toBe('已授权');
        act(() => {
            renderer.unmount();
        });

        mockGetAgentNotificationPermissionStatus.mockResolvedValue('denied');
        renderer = await renderOnce();
        expect(findRow(renderer.root, ROW.notificationPermission).props.value).toBe('未授权');
        act(() => {
            renderer.unmount();
        });

        // 查询不落定 → 首帧占位 checking（「申请中…」）
        mockGetAgentNotificationPermissionStatus.mockReturnValue(
            new Promise<never>(() => undefined),
        );
        renderer = await renderOnce();
        expect(findRow(renderer.root, ROW.notificationPermission).props.value).toBe('申请中…');
        act(() => {
            renderer.unmount();
        });
    });

    it('T-K10: denied 点击走 requestAgentNotificationPermissionManually 并按回执更新', async () => {
        setPlatform('android');
        mockGetAgentNotificationPermissionStatus.mockResolvedValue('denied');
        const {renderer} = await renderScreen();
        expect(findRow(renderer.root, ROW.notificationPermission).props.value).toBe('未授权');

        // 手动申请回执 authorized：权限行按回执翻新
        mockRequestAgentNotificationPermissionManually.mockResolvedValue(
            'authorized',
        );
        act(() => {
            findRow(renderer.root, ROW.notificationPermission).props.onPress();
        });
        // 点击后即时切 checking（手动申请中的防重入标记）
        expect(findRow(renderer.root, ROW.notificationPermission).props.value).toBe('申请中…');
        await flushPersist();
        expect(
            mockRequestAgentNotificationPermissionManually,
        ).toHaveBeenCalledTimes(1);
        expect(findRow(renderer.root, ROW.notificationPermission).props.value).toBe('已授权');
    });

    it('T-K10: checking 态点击不重复发起手动申请（防重入）', async () => {
        setPlatform('android');
        // 权限查询不落定 → 权限行停留在 checking
        mockGetAgentNotificationPermissionStatus.mockReturnValue(
            new Promise<never>(() => undefined),
        );
        const {renderer} = await renderScreen();
        expect(findRow(renderer.root, ROW.notificationPermission).props.value).toBe('申请中…');

        act(() => {
            findRow(renderer.root, ROW.notificationPermission).props.onPress();
        });
        await flushPersist();
        // checking（含 authorized）非 denied：点击早退，不发起手动申请
        expect(
            mockRequestAgentNotificationPermissionManually,
        ).not.toHaveBeenCalled();
    });

    it('T-K10: iOS 权限行不渲染', async () => {
        setPlatform('ios');
        const {renderer} = await renderScreen();
        expect(renderer.root.findAll(node => node.props.testID === ROW.notificationPermission)).toHaveLength(0);
        // iOS 不查询权限状态（平台门禁在屏幕侧的读取口）
        expect(mockGetAgentNotificationPermissionStatus).not.toHaveBeenCalled();
    });
});

// ── 压缩配置即时保存（保存按钮移除，改为修改即生效）────────────────────

describe('ChatConfigScreen 压缩配置即时保存', () => {
    beforeEach(() => {
        mockShowToast.mockReset();
        mockGetLlmStreamEnabled.mockReset().mockResolvedValue({ok: true, value: false});
        mockSetLlmStreamEnabled.mockReset().mockResolvedValue(undefined);
        // 子会话流式偏好默认开（chat.subagentStream 未设时 true），get 默认 resolve true。
        mockGetSubagentStreamEnabled.mockReset().mockResolvedValue({ok: true, value: true});
        mockSetSubagentStreamEnabled.mockReset().mockResolvedValue(undefined);
        mockGetThinkingContextEnabled.mockReset().mockResolvedValue({ok: true, value: false});
        mockSetThinkingContextEnabled.mockReset().mockResolvedValue(undefined);
        mockGetConditions.mockReset().mockResolvedValue({ok: true, value: {
            schemaVersion: 4,
            enabled: false,
            tokenRatio: 0.8,
            hideStartDepth: 6,
        }});
        mockSetConditions.mockReset().mockResolvedValue(undefined);
        mockReadBoolPref.mockReset().mockResolvedValue(false);
        mockWriteBoolPref.mockReset().mockResolvedValue({ok: true, value: undefined});
        mockSetKeepAliveResidentEnabled.mockReset().mockResolvedValue(undefined);
        mockEnsureAgentNotificationPermission.mockReset().mockResolvedValue(true);
        mockGetAgentNotificationPermissionStatus
            .mockReset()
            .mockResolvedValue('authorized');
        mockRequestAgentNotificationPermissionManually
            .mockReset()
            .mockResolvedValue('authorized');
        setPlatform('ios');
    });

    it('开启自动压缩开关即落库（无需保存按钮）', async () => {
        const {renderer} = await renderScreen();
        expectSwitch(renderer, ROW.compactionEnabled, false);

        await act(async () => {
            findRow(renderer.root, ROW.compactionEnabled).props.onPress();
        });
        await flushPersist();

        expect(mockSetConditions).toHaveBeenCalledTimes(1);
        expect(mockSetConditions).toHaveBeenCalledWith({
            schemaVersion: 4,
            enabled: true,
            tokenRatio: 0.8,
            hideStartDepth: 6,
        });
        expectSwitch(renderer, ROW.compactionEnabled, true);
    });

    it('启用但 token 比例为空 → toast 提示、开关回滚、不落库', async () => {
        mockGetConditions.mockResolvedValue({ok: true, value: {
            schemaVersion: 4,
            enabled: false,
            hideStartDepth: 6,
        }});
        const {renderer} = await renderScreen();

        await act(async () => {
            findRow(renderer.root, ROW.compactionEnabled).props.onPress();
        });
        await flushPersist();

        expect(mockSetConditions).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith('启用时至少填写 token 比例');
        expectSwitch(renderer, ROW.compactionEnabled, false);
    });

    it('落库失败 → toast 且开关回滚', async () => {
        mockSetConditions.mockRejectedValueOnce(new Error('盘炸了'));
        const {renderer} = await renderScreen();

        await act(async () => {
            findRow(renderer.root, ROW.compactionEnabled).props.onPress();
        });
        await flushPersist();

        expect(mockShowToast).toHaveBeenCalledWith('保存失败：盘炸了');
        expectSwitch(renderer, ROW.compactionEnabled, false);
    });
});

// ── 主题地基 Step 12：「主题色」行与「跟随系统明暗」开关 ──────────────────

describe('ChatConfigScreen 主题色与跟随系统明暗', () => {
    beforeEach(() => {
        mockShowToast.mockReset();
        mockGetLlmStreamEnabled.mockReset().mockResolvedValue({ok: true, value: false});
        mockSetLlmStreamEnabled.mockReset().mockResolvedValue(undefined);
        mockGetSubagentStreamEnabled.mockReset().mockResolvedValue({ok: true, value: true});
        mockSetSubagentStreamEnabled.mockReset().mockResolvedValue(undefined);
        mockGetThinkingContextEnabled.mockReset().mockResolvedValue({ok: true, value: false});
        mockSetThinkingContextEnabled.mockReset().mockResolvedValue(undefined);
        mockGetConditions.mockReset().mockResolvedValue({ok: true, value: {schemaVersion: 4, enabled: false, tokenRatio: 0.8, hideStartDepth: 6}});
        mockSetConditions.mockReset().mockResolvedValue(undefined);
        mockReadBoolPref.mockReset().mockResolvedValue(false);
        mockWriteBoolPref.mockReset().mockResolvedValue({ok: true, value: undefined});
        mockSetFollowSystem.mockReset().mockResolvedValue({ok: true, value: undefined});
        mockNavigate.mockReset();
        setPlatform('ios');
    });

    it('T-T5 入口：「主题色」行显示当前种子色，点击跳到 ThemePicker', async () => {
        const {renderer} = await renderScreen();
        const themeSeedRow = findRow(renderer.root, ROW.themeSeed);
        expect(themeSeedRow.props.accessibilityLabel).toBe(THEME_SEED_LABEL);
        expect(themeSeedRow.props.value).toBe('#007AFF');

        act(() => {
            themeSeedRow.props.onPress();
        });
        expect(mockNavigate).toHaveBeenCalledWith('ThemePicker');
    });

    it('「跟随系统明暗」开关初始为关，打开时调 context 的 setFollowSystem(true)', async () => {
        const {renderer} = await renderScreen();
        expectSwitch(renderer, ROW.followSystem, false);

        await toggleSwitchAsync(renderer.root, ROW.followSystem);
        expect(mockSetFollowSystem).toHaveBeenCalledWith(true);
        expect(mockAppUi.set).not.toHaveBeenCalled();
    });

    it('「跟随系统明暗」写入失败回滚到关并 toast', async () => {
        mockSetFollowSystem.mockResolvedValueOnce({ok: false, error: new Error('盘炸了')});
        const {renderer} = await renderScreen();

        await toggleSwitchAsync(renderer.root, ROW.followSystem);
        expectSwitch(renderer, ROW.followSystem, false);
        expect(mockShowToast).toHaveBeenCalledWith('保存失败：盘炸了');
    });
});
