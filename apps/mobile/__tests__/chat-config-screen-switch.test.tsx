/**
 * ChatConfigScreen（全部立即生效）：
 * 三个输出开关（父会话流式 / 子会话流式 / 思考提示词）写入失败时行自己回滚并 toast「设置失败」；
 * 压缩三行（隐藏起始深度 / 启用自动压缩 / 压缩比例）每次只提交自己的字段，其余字段保持已保存值。
 * 富文本消息、消息通知、通知权限与主题相关行已迁到「我的」入口页（profile-tab-screen.test.tsx）。
 *
 * 照 fetch-models-sheet.test.tsx 的 TestRenderer 直测风格。页面用 ui/preference-row 的行拼成，
 * 不 mock 行组件：开关状态取行内开关（`${testID}-switch`）的 accessibilityState.checked，
 * 点整行（行的 onPress）即切换——与真实交互一致。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Button as PaperButton} from 'react-native-paper';
// 输入弹窗（ui/dialog）里的输入框是 RN TextInput，不再是 paper 的。
import {TextInput as DialogInput} from 'react-native';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});

// SettingsPage 读底部安全区给滚动留白；测试里没有 SafeAreaProvider，给固定 insets。
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context') as typeof import('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

// 行组件（ui/preference-row）的提示通道与页面用的是同一个 mock。
jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

const mockShowToast = jest.fn();

const mockGetLlmStreamEnabled = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSetLlmStreamEnabled = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockGetSubagentStreamEnabled = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSetSubagentStreamEnabled = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockGetThinkingContextEnabled = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSetThinkingContextEnabled = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockGetConditions = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSetConditions = jest.fn<(...args: unknown[]) => Promise<unknown>>();

// mockRuntime 是喂给 ChatConfigService 的偏好/压缩条件替身（registry mock 的
// chatConfig 槽用它装配真实服务）；ChatConfigScreen 自 mobile-boundary 片6 起不再经 useRuntime
// 取 runtime（就绪判定走 status），原 useRuntime 的 jest.mock 死替身已随 hook 退役删除。
// 压缩条件给全 CompactionConditionsService 四成员：类型满足，用例只走 get/set 两口。
const mockRuntime = {
    preferences: {
        getLlmStreamEnabled: mockGetLlmStreamEnabled,
        setLlmStreamEnabled: mockSetLlmStreamEnabled,
        getSubagentStreamEnabled: mockGetSubagentStreamEnabled,
        setSubagentStreamEnabled: mockSetSubagentStreamEnabled,
        getThinkingContextEnabled: mockGetThinkingContextEnabled,
        setThinkingContextEnabled: mockSetThinkingContextEnabled,
    },
    compactionConditionsRepository: {
        getConditions: mockGetConditions,
        setConditions: mockSetConditions,
        shouldRequestCompaction: jest.fn(),
        getHideStartDepth: jest.fn(),
    },
};

const mockAppUi = {get: jest.fn(), set: jest.fn()};

import {fakeServices, resetFakeServices} from '../test-utils/fake-services';

// ChatConfigScreen 已切 registry 取件（Container.get('chatConfig')）：测试按槽给替身
// （spec §10.1），读未填槽即抛；槽里装真实服务，core 偏好 / 压缩条件用上面的 mock。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

/** 用当前 mock 装配真实 chatConfig 服务（每次 beforeEach 重装槽，吃到最新 mock 值）。
 *  对象装配拍板②：ChatConfigService 零参构造，preferences / compactionConditionsRepository /
 *  uiPref 三依赖改类内取值属性经登记表现取，槽逐名给 mockRuntime / mockAppUi 替身。 */
function buildChatConfig() {
    fakeServices('preferences', mockRuntime.preferences);
    fakeServices('compactionConditionsRepository', mockRuntime.compactionConditionsRepository);
    fakeServices('uiPrefRepository', mockAppUi);
    return new (jest.requireActual<typeof import('@/lib/service/chat-config/impl/chat-config.service')>('@/lib/service/chat-config/impl/chat-config.service').ChatConfigService)();
}

import {ChatConfigScreen} from '@/screens/chat/ChatConfigScreen';
import {coreT} from '@/lib/utils/i18n/core';
import {UiHost, treeText} from './helpers/ui-test-utils';

// 行的 testID（与页面一致）；断言按 testID 找行与行内开关。
const ROW = {
    streamParent: 'chat-config-stream-parent',
    streamSub: 'chat-config-stream-sub',
    thinkingPrompt: 'chat-config-thinking-prompt',
    compactionHiddenDepth: 'chat-config-compaction-hidden-depth',
    compactionEnabled: 'chat-config-compaction-enabled',
    compactionTokenRatio: 'chat-config-compaction-token-ratio',
} as const;

const SAVED_CONDITIONS = {
    schemaVersion: 4,
    enabled: false,
    tokenRatio: 0.8,
    hideStartDepth: 6,
};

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

async function renderScreen() {
    let renderer: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(
            <UiHost>
                <ChatConfigScreen />
            </UiHost>,
        );
    });
    await flushPersist();
    return {renderer: renderer!};
}

/** 同步点一下开关行（只 flush 渲染，不等持久化 promise），便于断言乐观翻转的中间态。 */
function toggleSwitchSync(root: TestRenderer.ReactTestInstance, testID: string) {
    act(() => {
        findRow(root, testID).props.onPress();
    });
}

/** 等持久化 promise 链落定（reject 后的回滚也在此生效）。 */
async function flushPersist() {
    for (let i = 0; i < 6; i++) {
        await act(async () => {
            await Promise.resolve();
        });
    }
}

/** 点一下开关行并等持久化 promise 落定（不断言中间态的用例用这个）。 */
async function toggleSwitchAsync(
    root: TestRenderer.ReactTestInstance,
    testID: string,
) {
    toggleSwitchSync(root, testID);
    await flushPersist();
}

/** 点文本行弹出输入框后的操作句柄：改输入、看错误、点「确定」。 */
function openTextDialog(renderer: TestRenderer.ReactTestRenderer, testID: string) {
    act(() => {
        findRow(renderer.root, testID).props.onPress();
    });
    return {
        input: (text: string) => {
            act(() => {
                renderer.root.findAllByType(DialogInput)[0].props.onChangeText(text);
            });
        },
        errorText: () => treeText(renderer.root.findByProps({testID: `${testID}-dialog`})),
        confirm: () => {
            act(() => {
                renderer.root.findAllByType(PaperButton).find(n => treeText(n) === coreT({key: 'ui.common.confirm'}))?.props.onPress?.();
            });
        },
        confirmDisabled: () => renderer.root.findAllByType(PaperButton).find(n => treeText(n) === coreT({key: 'ui.common.confirm'}))?.props.disabled,
    };
}

function resetMocks() {
    mockShowToast.mockReset();
    mockGetLlmStreamEnabled.mockReset().mockResolvedValue({ok: true, value: false});
    mockSetLlmStreamEnabled.mockReset().mockResolvedValue({ok: true, value: undefined});
    // 子会话流式偏好默认开（chat.subagentStream 未设时 true），get 默认 resolve true。
    mockGetSubagentStreamEnabled.mockReset().mockResolvedValue({ok: true, value: true});
    mockSetSubagentStreamEnabled.mockReset().mockResolvedValue({ok: true, value: undefined});
    mockGetThinkingContextEnabled.mockReset().mockResolvedValue({ok: true, value: false});
    mockSetThinkingContextEnabled.mockReset().mockResolvedValue({ok: true, value: undefined});
    mockGetConditions.mockReset().mockResolvedValue({ok: true, value: SAVED_CONDITIONS});
    mockSetConditions.mockReset().mockResolvedValue({ok: true, value: undefined});
    resetFakeServices();
    fakeServices('chatConfig', buildChatConfig());
}

describe('ChatConfigScreen 开关持久化失败回滚', () => {
    beforeEach(resetMocks);

    it('B-3: 父会话流式写入失败回滚并 toast', async () => {
        mockSetLlmStreamEnabled.mockRejectedValueOnce(new Error('盘炸了'));
        const {renderer} = await renderScreen();
        expectSwitch(renderer, ROW.streamParent, false);

        toggleSwitchSync(renderer.root, ROW.streamParent);
        expectSwitch(renderer, ROW.streamParent, true);

        // reject 落定后回滚到原值
        await flushPersist();
        expectSwitch(renderer, ROW.streamParent, false);
        expect(mockShowToast).toHaveBeenCalledWith('设置失败：盘炸了', {kind: 'error'});
    });

    it('B-3: 思考提示词写入失败回滚并 toast', async () => {
        mockSetThinkingContextEnabled.mockRejectedValueOnce(new Error('盘炸了'));
        const {renderer} = await renderScreen();

        await toggleSwitchAsync(renderer.root, ROW.thinkingPrompt);
        expectSwitch(renderer, ROW.thinkingPrompt, false);
        expect(mockShowToast).toHaveBeenCalledWith('设置失败：盘炸了', {kind: 'error'});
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
        expect(mockShowToast).toHaveBeenCalledWith('设置失败：盘炸了', {kind: 'error'});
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
        expect(mockSetLlmStreamEnabled).toHaveBeenCalledWith(true);
        expect(mockShowToast).not.toHaveBeenCalled();
    });
});

// ── 压缩配置即时保存（每次只提交自己的字段）──────────────────────────

describe('ChatConfigScreen 压缩配置即时保存', () => {
    beforeEach(resetMocks);

    it('开启自动压缩开关即落库（无需保存按钮），比例与深度保持已保存值', async () => {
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

    it('改压缩比例只调一次 setConditions，enabled / hideStartDepth 保持已保存值', async () => {
        mockGetConditions.mockResolvedValue({ok: true, value: {...SAVED_CONDITIONS, enabled: true, hideStartDepth: 9}});
        const {renderer} = await renderScreen();
        expect(findRow(renderer.root, ROW.compactionTokenRatio).props.value).toBe('0.8');
        mockSetConditions.mockClear();

        const dialog = openTextDialog(renderer, ROW.compactionTokenRatio);
        dialog.input('0.5');
        await act(async () => {
            dialog.confirm();
        });
        await flushPersist();

        expect(mockSetConditions).toHaveBeenCalledTimes(1);
        expect(mockSetConditions).toHaveBeenCalledWith({schemaVersion: 4, enabled: true, tokenRatio: 0.5, hideStartDepth: 9});
        expect(findRow(renderer.root, ROW.compactionTokenRatio).props.value).toBe('0.5');
        expectSwitch(renderer, ROW.compactionEnabled, true);
    });

    it('改隐藏起始深度只提交 hideStartDepth，比例不变', async () => {
        const {renderer} = await renderScreen();
        mockSetConditions.mockClear();

        const dialog = openTextDialog(renderer, ROW.compactionHiddenDepth);
        dialog.input('12');
        await act(async () => {
            dialog.confirm();
        });
        await flushPersist();

        expect(mockSetConditions).toHaveBeenCalledTimes(1);
        expect(mockSetConditions).toHaveBeenCalledWith({schemaVersion: 4, enabled: false, tokenRatio: 0.8, hideStartDepth: 12});
        expect(findRow(renderer.root, ROW.compactionHiddenDepth).props.value).toBe('12');
    });

    it('隐藏深度写入未返回时再拨开关：后一次提交带上前一次的深度，两次写入排队不并发', async () => {
        const {renderer} = await renderScreen();
        mockSetConditions.mockClear();
        let release!: () => void;
        const first = new Promise<void>(resolve => {
            release = resolve;
        });
        let calls = 0;
        let inFlight = 0;
        let maxInFlight = 0;
        mockSetConditions.mockImplementation(async () => {
            calls += 1;
            inFlight += 1;
            maxInFlight = Math.max(maxInFlight, inFlight);
            if (calls === 1) {
                await first;
            }
            inFlight -= 1;
        });

        const dialog = openTextDialog(renderer, ROW.compactionHiddenDepth);
        dialog.input('12');
        await act(async () => {
            dialog.confirm();
        });
        // 深度的写入还挂着：开关行照样提交（不阻塞界面），但落盘排在它后面，此刻服务层只收到第一笔。
        toggleSwitchSync(renderer.root, ROW.compactionEnabled);
        await flushPersist();
        expect(mockSetConditions).toHaveBeenCalledTimes(1);
        expect(maxInFlight).toBe(1);
        await act(async () => {
            release();
            await Promise.resolve();
        });
        await flushPersist();
        expect(mockSetConditions).toHaveBeenCalledTimes(2);
        expect(maxInFlight).toBe(1);
        expect(mockSetConditions).toHaveBeenLastCalledWith({schemaVersion: 4, enabled: true, tokenRatio: 0.8, hideStartDepth: 12});
    });

    it('比例输入非数字 / 空：弹窗内报错、不调 setConditions', async () => {
        mockGetConditions.mockResolvedValue({ok: true, value: {...SAVED_CONDITIONS, enabled: true}});
        const {renderer} = await renderScreen();

        const dialog = openTextDialog(renderer, ROW.compactionTokenRatio);
        dialog.input('abc');
        expect(dialog.errorText()).toContain(coreT({key: 'ui.chat_config.token_ratio_number'}));
        expect(dialog.confirmDisabled()).toBe(true);
        dialog.confirm();
        dialog.input('   ');
        expect(dialog.errorText()).toContain(coreT({key: 'ui.chat_config.token_ratio_number'}));
        expect(dialog.confirmDisabled()).toBe(true);
        await flushPersist();

        expect(mockSetConditions).not.toHaveBeenCalled();
        expect(findRow(renderer.root, ROW.compactionTokenRatio).props.value).toBe('0.8');
    });

    it('启用但没有比例 → 开关回滚、toast 提示必填、不落库', async () => {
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
        expect(mockShowToast).toHaveBeenCalledWith(`设置失败：${coreT({key: 'ui.chat_config.token_ratio_required'})}`, {kind: 'error'});
        expectSwitch(renderer, ROW.compactionEnabled, false);
    });

    it('开关落库失败 → toast 且开关回滚', async () => {
        mockSetConditions.mockRejectedValueOnce(new Error('盘炸了'));
        const {renderer} = await renderScreen();

        await act(async () => {
            findRow(renderer.root, ROW.compactionEnabled).props.onPress();
        });
        await flushPersist();

        expect(mockShowToast).toHaveBeenCalledWith('设置失败：盘炸了', {kind: 'error'});
        expectSwitch(renderer, ROW.compactionEnabled, false);
    });

    it('比例落库 reject → 输入行回到旧值并 toast', async () => {
        mockGetConditions.mockResolvedValue({ok: true, value: {...SAVED_CONDITIONS, enabled: true}});
        mockSetConditions.mockRejectedValueOnce(new Error('盘炸了'));
        const {renderer} = await renderScreen();

        const dialog = openTextDialog(renderer, ROW.compactionTokenRatio);
        dialog.input('0.5');
        dialog.confirm();
        expect(findRow(renderer.root, ROW.compactionTokenRatio).props.value).toBe('0.5');
        await flushPersist();

        expect(mockShowToast).toHaveBeenLastCalledWith('设置失败：盘炸了', {kind: 'error'});
        expect(findRow(renderer.root, ROW.compactionTokenRatio).props.value).toBe('0.8');
    });

    it('未启用时不渲染比例行', async () => {
        const {renderer} = await renderScreen();
        expect(renderer.root.findAll(node => node.props.testID === ROW.compactionTokenRatio)).toHaveLength(0);
    });
});

// ── 已迁出到入口页的行不再出现 ──────────────────────────────────────

describe('ChatConfigScreen 页面只留输出开关与压缩配置', () => {
    beforeEach(resetMocks);

    it('页面里不再有 theme / rich text / notification 行', async () => {
        const {renderer} = await renderScreen();
        for (const testID of ['chat-config-rich-text', 'chat-config-notifications', 'chat-config-notification-permission', 'chat-config-theme-seed', 'chat-config-themeMode', 'chat-config-follow-system']) {
            expect(renderer.root.findAll(node => node.props.testID === testID)).toHaveLength(0);
        }
        // 比例行只在启用后渲染（默认未启用），这里只查其余行。
        for (const testID of Object.values(ROW).filter(id => id !== ROW.compactionTokenRatio)) {
            expect(renderer.root.findAll(node => node.props.testID === testID).length).toBeGreaterThanOrEqual(1);
        }
    });
});
