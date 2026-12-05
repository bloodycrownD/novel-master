import React from 'react';
import type {UiPrefStore} from '@/lib/repository/port/ui-pref.port';
import {APP_UI_KEY_UPDATES_LAST_CHECK_STATUS, APP_UI_KEY_UPDATES_SNOOZE_UNTIL} from '@/lib/repository/app-ui-keys';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Result} from '@novel-master/core/errors';
import {UpdateCheckHost} from '@/lib/components/updates/UpdateCheckHost';

/** 未写值的 store：auto-check 回退默认开。更新专用偏好直接落在服务里，mock 打在 store 上。 */
type MockGetResult = {ok: true; value: string | undefined} | {ok: false; error: Error};
const mockGet = jest.fn<Promise<MockGetResult>, [string]>(async () => ({ok: true, value: undefined}));
const mockSet = jest.fn<Promise<void>, []>(async () => undefined);
const mockStore = {get: mockGet, set: mockSet, listKeys: jest.fn(async () => [])} as unknown as UiPrefStore;

const mockCheckForUpdates = jest.fn();
const mockShowToast = jest.fn();

let modalProps: {
    visible?: boolean;
    kind?: string;
    onClose?: () => void;
    onSnoozeToday?: () => void | Promise<void>;
} | null = null;

jest.mock('@/lib/components/app/novel-master-context', () => ({
    useNovelMaster: () => ({
        status: 'ready',
    }),
}));

jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

// 更新检查经注册表取：服务是真实实现，偏好 store 与网络检查是上面的 mock。
jest.mock('@/lib/service/services', () => ({
    Services: {get: () => ({updates: jest.requireActual('@/lib/service/updates/updates.service').createUpdatesService({store: mockStore})})},
}));

jest.mock('@/lib/service/updates/check-for-updates', () => {
    const legacy = {
    checkForUpdates: (...args: unknown[]) => mockCheckForUpdates(...args),
};
    return {...legacy, CheckForUpdates: {check: legacy.checkForUpdates}};
});

jest.mock('@/lib/components/updates/UpdateCheckResultModal', () => ({
    UpdateCheckResultModal: (props: typeof modalProps & object) => {
        modalProps = props;
        return null;
    },
}));

jest.mock('react-native', () => ({
    Alert: {alert: jest.fn()},
    Linking: {openURL: jest.fn()},
}));

function TestHost() {
    return <UpdateCheckHost />;
}

async function flushAutoCheck(): Promise<void> {
    await act(async () => {
        jest.advanceTimersByTime(2000);
        await Promise.resolve();
        await Promise.resolve();
    });
}

describe('useAutoUpdateCheck', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        modalProps = null;
        mockCheckForUpdates.mockClear();
        mockGet.mockClear().mockResolvedValue({ok: true as const, value: undefined});
        mockSet.mockClear().mockResolvedValue(undefined);
        // checkForUpdates 已知失败走 Result（错误通道迁移六期），mock 同步包一层。
        mockCheckForUpdates.mockResolvedValue(
            Result.ok({
                status: 'up-to-date',
                remoteVersion: '1.0.0',
            }),
        );
        mockShowToast.mockClear();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('shows result modal when up-to-date and not snoozed', async () => {
        act(() => {
            TestRenderer.create(<TestHost />);
        });
        await flushAutoCheck();
        expect(mockCheckForUpdates).toHaveBeenCalledTimes(1);
        expect(modalProps?.visible).toBe(true);
        expect(modalProps?.kind).toBe('up-to-date');
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('does not show modal while snooze is active but still checks', async () => {
        const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
        mockGet.mockImplementation(async (key: string) => (key === APP_UI_KEY_UPDATES_SNOOZE_UNTIL ? {ok: true as const, value: future} : {ok: true as const, value: undefined}));

        act(() => {
            TestRenderer.create(<TestHost />);
        });
        await flushAutoCheck();

        expect(mockCheckForUpdates).toHaveBeenCalled();
        expect(mockSet).toHaveBeenCalledWith(APP_UI_KEY_UPDATES_LAST_CHECK_STATUS, 'up-to-date');
        expect(modalProps?.visible).toBe(false);
    });

    it('shows modal when snooze has expired', async () => {
        const past = new Date(Date.now() - 60 * 60 * 1000).toISOString();
        mockGet.mockImplementation(async (key: string) => (key === APP_UI_KEY_UPDATES_SNOOZE_UNTIL ? {ok: true as const, value: past} : {ok: true as const, value: undefined}));

        act(() => {
            TestRenderer.create(<TestHost />);
        });
        await flushAutoCheck();

        expect(mockCheckForUpdates).toHaveBeenCalled();
        expect(modalProps?.visible).toBe(true);
        expect(modalProps?.kind).toBe('up-to-date');
    });

    it('treats unparseable snooze value as not snoozed', async () => {
        mockGet.mockImplementation(async (key: string) => (key === APP_UI_KEY_UPDATES_SNOOZE_UNTIL ? {ok: true as const, value: 'garbage'} : {ok: true as const, value: undefined}));

        act(() => {
            TestRenderer.create(<TestHost />);
        });
        await flushAutoCheck();

        expect(mockCheckForUpdates).toHaveBeenCalled();
        expect(modalProps?.visible).toBe(true);
        expect(modalProps?.kind).toBe('up-to-date');
    });

    it('shows modal again on next mount after close without snooze', async () => {
        let renderer: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(<TestHost />);
        });
        await flushAutoCheck();
        expect(modalProps?.visible).toBe(true);

        await act(async () => {
            modalProps?.onClose?.();
        });
        expect(modalProps?.visible).toBe(false);

        act(() => {
            renderer!.unmount();
            TestRenderer.create(<TestHost />);
        });
        await flushAutoCheck();
        expect(mockCheckForUpdates).toHaveBeenCalled();
        expect(modalProps?.visible).toBe(true);
    });

    it('writes snooze and hides modal when user taps snooze', async () => {
        act(() => {
            TestRenderer.create(<TestHost />);
        });
        await flushAutoCheck();
        expect(modalProps?.visible).toBe(true);

        await act(async () => {
            await modalProps?.onSnoozeToday?.();
        });

        expect(mockSet).toHaveBeenCalledWith(APP_UI_KEY_UPDATES_SNOOZE_UNTIL, expect.any(String));
        expect(modalProps?.visible).toBe(false);
    });

    it('shows error modal when check fails and not snoozed', async () => {
        mockCheckForUpdates.mockRejectedValue(new Error('network'));

        act(() => {
            TestRenderer.create(<TestHost />);
        });
        await flushAutoCheck();

        expect(mockSet).toHaveBeenCalledWith(APP_UI_KEY_UPDATES_LAST_CHECK_STATUS, 'error');
        expect(modalProps?.visible).toBe(true);
        expect(modalProps?.kind).toBe('error');
    });

    it('update-available keeps toast flow without result modal', async () => {
        mockCheckForUpdates.mockResolvedValue(
            Result.ok({
                status: 'update-available',
                remoteVersion: '9.9.9',
                releaseUrl: 'https://example.com',
                releaseNotesExcerpt: '',
            }),
        );

        act(() => {
            TestRenderer.create(<TestHost />);
        });
        await flushAutoCheck();

        expect(modalProps?.visible).toBe(false);
        expect(mockShowToast).toHaveBeenCalledWith(
            '发现新版本 9.9.9',
            expect.objectContaining({actionLabel: '查看'}),
        );
    });

    it('update-available still shows toast while snooze is active', async () => {
        const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
        mockGet.mockImplementation(async (key: string) => (key === APP_UI_KEY_UPDATES_SNOOZE_UNTIL ? {ok: true as const, value: future} : {ok: true as const, value: undefined}));
        mockCheckForUpdates.mockResolvedValue(
            Result.ok({
                status: 'update-available',
                remoteVersion: '9.9.9',
                releaseUrl: 'https://example.com',
                releaseNotesExcerpt: '',
            }),
        );

        act(() => {
            TestRenderer.create(<TestHost />);
        });
        await flushAutoCheck();

        expect(mockCheckForUpdates).toHaveBeenCalled();
        expect(mockSet).toHaveBeenCalledWith(APP_UI_KEY_UPDATES_LAST_CHECK_STATUS, 'available');
        expect(modalProps?.visible).toBe(false);
        expect(mockShowToast).toHaveBeenCalledWith(
            '发现新版本 9.9.9',
            expect.objectContaining({actionLabel: '查看'}),
        );
    });

    it('B-5: 偏好读失败（Result.err）被兑住，走失败持久化与错误弹窗', async () => {
        // 错误通道迁移四期：auto-check 未写值回退默认开（readBoolPref，继续检查）；
        // 读 snooze 失败（Result.err）未知静音状态，按「读偏好失败」终端收口（fail 路径）。
        mockGet.mockImplementation(async (key: string) => (key === APP_UI_KEY_UPDATES_SNOOZE_UNTIL ? {ok: false as const, error: new Error('pref boom')} : {ok: true as const, value: undefined}));

        act(() => {
            TestRenderer.create(<TestHost />);
        });
        await flushAutoCheck();

        expect(mockSet).toHaveBeenCalledWith(APP_UI_KEY_UPDATES_LAST_CHECK_STATUS, 'error');
        expect(modalProps?.visible).toBe(true);
        expect(modalProps?.kind).toBe('error');
    });

    it('B-5: readSnoozeUntil reject 同样被兑住', async () => {
        mockGet.mockImplementation(async (key: string) => {
            if (key === APP_UI_KEY_UPDATES_SNOOZE_UNTIL) {
                throw new Error('snooze boom');
            }
            return {ok: true as const, value: undefined};
        });

        act(() => {
            TestRenderer.create(<TestHost />);
        });
        await flushAutoCheck();

        expect(mockSet).toHaveBeenCalledWith(APP_UI_KEY_UPDATES_LAST_CHECK_STATUS, 'error');
        expect(modalProps?.visible).toBe(true);
        expect(modalProps?.kind).toBe('error');
    });

    it('B-5: persistFailedUpdateCheck 自身 reject 不冒泡（显式 catch）', async () => {
        mockCheckForUpdates.mockRejectedValue(new Error('network'));
        mockSet.mockRejectedValue(new Error('disk'));

        act(() => {
            TestRenderer.create(<TestHost />);
        });
        await flushAutoCheck();
        // 存储同源故障时错误弹窗仍要出现，且不产生 unhandled rejection
        expect(modalProps?.visible).toBe(true);
        expect(modalProps?.kind).toBe('error');
    });

    it('B-5: snooze 写入失败 toast 且弹窗保持打开', async () => {
        act(() => {
            TestRenderer.create(<TestHost />);
        });
        await flushAutoCheck();
        expect(modalProps?.visible).toBe(true);

        mockSet.mockRejectedValueOnce(new Error('write fail'));
        await act(async () => {
            await modalProps?.onSnoozeToday?.();
        });

        expect(mockShowToast).toHaveBeenCalledWith('设置失败：write fail', {kind: 'error'});
        expect(modalProps?.visible).toBe(true);
    });

    it('B-5: 前往下载外跳失败 toast（对齐 AboutScreen openLink）', async () => {
        mockCheckForUpdates.mockResolvedValue(
            Result.ok({
                status: 'update-available',
                remoteVersion: '9.9.9',
                releaseUrl: 'https://example.com',
                releaseNotesExcerpt: '',
            }),
        );

        act(() => {
            TestRenderer.create(<TestHost />);
        });
        await flushAutoCheck();

        // toast 的「查看」打开 Alert，再点「前往下载」触发 Linking.openURL
        const {Alert, Linking} = require('react-native');
        Alert.alert.mockClear();
        const toastOptions = mockShowToast.mock.calls[0]?.[1];
        expect(toastOptions?.onAction).toBeInstanceOf(Function);
        act(() => {
            toastOptions.onAction();
        });

        const buttons = Alert.alert.mock.calls[0]?.[2] as Array<{
            text: string;
            onPress?: () => void;
        }>;
        const download = buttons?.find(b => b.text === '前往下载');
        expect(download?.onPress).toBeInstanceOf(Function);

        Linking.openURL.mockRejectedValueOnce(new Error('no browser'));
        await act(async () => {
            download.onPress?.();
            await Promise.resolve();
        });

        expect(Linking.openURL).toHaveBeenCalledWith('https://example.com');
        expect(mockShowToast).toHaveBeenCalledWith('无法打开链接：no browser', {kind: 'error'});
    });
});
