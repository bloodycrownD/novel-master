/**
 * workspace-push spec T-WP8（mobile）——推送确认流：Step 13 起按钮提纯为
 * ui/vfs-file-manager 纯组件，确认弹窗与推送动作归 useVfsFileManager，本测试
 * 改以宿主形态走 hook 断言：
 * - 点击弹确认：标题/一句话覆盖事实与不可撤销，推送按钮 destructive；
 * - 取消不调用 pushSessionTemplate；
 * - 确认调用 sessions.pushSessionTemplate 且出「推送完成」 toast + onPushed。
 */
import React from 'react';
import {Alert} from 'react-native';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';

const alertSpy = jest.spyOn(Alert, 'alert');
const mockShowToast = jest.fn();
const mockPushTemplate = jest.fn();

jest.mock('@react-navigation/native', () => ({
    useFocusEffect: () => undefined,
    useIsFocused: () => true,
}));

// runtime 引用必须模块级稳定：hook 的 reload 依赖含 runtime，内联对象每轮渲染
// 换引用会让 reload effect 死循环。
const mockRuntime = {
    sessions: {pushSessionTemplate: mockPushTemplate},
    workplace: jest.fn(),
    sessionKkv: {clearSession: jest.fn(async () => undefined), listKeys: jest.fn(async () => [])},
};

jest.mock('@/hooks/useRuntime', () => ({
    useRuntime: () => mockRuntime,
}));

jest.mock('@/theme/ThemeProvider', () => ({
    useTheme: () => ({
        tokens: {
            background: '#000',
            surface: '#111',
            border: '#222',
            text: '#fff',
            textSecondary: '#ccc',
            primary: '#08f',
            danger: '#f00',
        },
    }),
}));

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#000',
            surface: '#111',
            border: '#222',
            text: '#fff',
            textSecondary: '#ccc',
            primary: '#08f',
            danger: '#f00',
        },
    }),
}));

jest.mock('@/hooks/useDismissOverlaysOnBlur', () => ({
    useDismissOverlaysOnBlur: () => undefined,
}));

jest.mock('@/components/chrome/ToastHost', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

jest.mock('@/components/sheet/BottomSheetMenu', () => ({
    BottomSheetMenu: () => null,
}));

jest.mock('@/components/sheet/DirectoryRuleSheet', () => ({
    DirectoryRuleSheet: () => null,
}));

jest.mock('@/lib/repository/vfs-io.repository', () => ({
    VfsZipService: {exportZip: jest.fn(), importZip: jest.fn()},
    VfsCharacterCardService: {import: jest.fn()},
    VfsSingleFileService: {exportFile: jest.fn(), importFile: jest.fn()},
}));

import {VfsFileManager} from '@/ui/vfs-file-manager/VfsFileManager';
import {useVfsFileManager} from '@/lib/hooks/useVfsFileManager';

const list = jest.fn(async () => ({ok: true as const, value: []}));

function flushPromises(): Promise<void> {
    return new Promise(resolve => setImmediate(resolve));
}

function Host({onPushed}: {onPushed?: () => void}) {
    const fm = useVfsFileManager({
        scope: {kind: 'session', projectId: 'p-1', sessionId: 's-1'},
        vfs: {list} as never,
        onOpenFile: () => {},
        pushToParent: {
            scope: {kind: 'session', sessionId: 's-1'},
            onPushed,
        },
    });
    return <VfsFileManager fm={fm} />;
}

/** 取 Alert.alert 第 N 次调用的按钮数组。 */
function alertButtons(callIndex = 0): Array<{
    text: string;
    style?: string;
    onPress?: () => void;
}> {
    return (alertSpy.mock.calls[callIndex]?.[2] ?? []) as Array<{
        text: string;
        style?: string;
        onPress?: () => void;
    }>;
}

async function mountButton(onPushed?: () => void) {
    let renderer: TestRenderer.ReactTestRenderer | undefined;
    await act(async () => {
        renderer = TestRenderer.create(<Host onPushed={onPushed} />);
        await flushPromises();
    });
    if (renderer == null) {
        throw new Error('渲染失败');
    }
    return renderer;
}

describe('推送确认流（T-WP8，hook → repository）', () => {
    let renderer: TestRenderer.ReactTestRenderer | undefined;

    beforeEach(() => {
        jest.clearAllMocks();
    });

    afterEach(() => {
        if (renderer != null) {
            act(() => {
                renderer!.unmount();
            });
        }
        renderer = undefined;
    });

    it('点击弹确认：文案一句话讲清覆盖事实与不可撤销，推送按钮 destructive', async () => {
        renderer = await mountButton();
        await act(async () => {
            renderer!.root
                .findByProps({accessibilityLabel: '推送到项目工作区'})
                .props.onPress();
            await flushPromises();
        });

        expect(alertSpy).toHaveBeenCalledTimes(1);
        const [title, message] = alertSpy.mock.calls[0]!;
        expect(title).toBe('推送到项目工作区');
        expect(String(message)).toContain('将用当前聊天工作区覆盖项目工作区');
        // 2026-09-08 真机反馈：不展开项目工作区作用说明，保留不可撤销提示。
        expect(String(message)).toContain('无法撤销');
        expect(String(message)).not.toContain('模板母本');
        const buttons = alertButtons();
        expect(buttons.map(b => b.text)).toEqual(['取消', '推送']);
        expect(buttons[1]!.style).toBe('destructive');
        // 弹确认阶段不调用推送
        expect(mockPushTemplate).not.toHaveBeenCalled();
    });

    it('取消不调用 pushSessionTemplate、不出 toast', async () => {
        renderer = await mountButton();
        await act(async () => {
            renderer!.root
                .findByProps({accessibilityLabel: '推送到项目工作区'})
                .props.onPress();
            await flushPromises();
        });
        // 「取消」按钮无 onPress（RN Alert 风格约定，dismiss 即无事发生）；
        // 弹窗停留在待确认状态期间不得发生任何推送。
        expect(alertButtons()[0]!.onPress).toBeUndefined();
        expect(mockPushTemplate).not.toHaveBeenCalled();
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('确认调用 pushSessionTemplate 并出「推送完成」 toast + onPushed 回调', async () => {
        const onPushed = jest.fn();
        renderer = await mountButton(onPushed);
        await act(async () => {
            renderer!.root
                .findByProps({accessibilityLabel: '推送到项目工作区'})
                .props.onPress();
            await flushPromises();
        });
        mockPushTemplate.mockResolvedValueOnce({ok: true, value: undefined});
        await act(async () => {
            alertButtons()[1]!.onPress!();
            await flushPromises();
        });

        expect(mockPushTemplate).toHaveBeenCalledTimes(1);
        expect(mockPushTemplate).toHaveBeenCalledWith('s-1');
        expect(mockShowToast).toHaveBeenCalledWith('推送完成');
        expect(onPushed).toHaveBeenCalledTimes(1);
    });
});
