import React from 'react';
import type {UiPrefStore} from '@/lib/repository/ui-pref/port/ui-pref.port';
import {UiPrefRepository} from '@/lib/repository/ui-pref/impl/ui-pref.repository';
import {APP_UI_KEY_UPDATES_LAST_CHECK_STATUS, APP_UI_KEY_UPDATES_SNOOZE_UNTIL} from '@/lib/repository/ui-pref/app-ui-keys';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Result, type UpdateCheckData} from '@novel-master/core/common';
import type {ToastOptions} from '@/ui/toast/toast-context';
import {UpdateCheckHost} from '@/components/updates/UpdateCheckHost';
import {UpdatesService} from '@/lib/service/updates/impl/updates.service';
import {fakeServices} from '../test-utils/fake-services';

/** 未写值的 store：auto-check 回退默认开。更新专用偏好直接落在服务里，mock 打在 store 上。 */
type MockGetResult = {ok: true; value: string | undefined} | {ok: false; error: Error};
const mockGet = jest.fn<(key: string) => Promise<MockGetResult>>(async () => ({ok: true, value: undefined}));
const mockSet = jest.fn<(key: string, value: string) => Promise<Result<void, Error>>>(async () => Result.ok(undefined));
// 真仓储实例叠 mock 的 get / set：服务方法体调的 readBoolPref / writeBoolPref 是仓储的真方法
// （ui-pref fold 后折进 UiPrefStore），mock 只截数据原语，'true'/'false' 解析口径保持真实。
// 对象装配拍板①后工厂 create 退役：行体 new（零参构造，kkv 类内现取——get/set 已覆写，触不到）。
const mockStore = Object.assign(new UiPrefRepository(), {get: mockGet, set: mockSet}) as unknown as UiPrefStore;

type CheckData = Pick<UpdateCheckData, 'status' | 'remoteVersion'> & Partial<Pick<UpdateCheckData, 'releaseUrl' | 'releaseNotesExcerpt'>>;
const mockCheckForUpdates = jest.fn<(...args: unknown[]) => Promise<Result<CheckData, Error>>>();
const mockShowToast = jest.fn<(message: string, options?: ToastOptions) => void>();

let modalProps: {
    visible?: boolean;
    kind?: string;
    onClose?: () => void;
    onSnoozeToday?: () => void | Promise<void>;
} | null = null;

jest.mock('@/components/app/novel-master-context', () => ({
    useNovelMaster: () => ({
        status: 'ready',
    }),
}));

jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

// 更新检查已切 registry 取件（Container.get('updates')）：测试按槽给替身（spec §10.1），
// 槽里装真实服务，偏好 store 与网络检查是上面的 mock。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
// 对象装配后 UpdatesService 无构造参数：uiPref 槽给 mock store（类内取值属性现取）。
fakeServices('uiPrefRepository', mockStore);
fakeServices('updates', new UpdatesService());

// 网络检查已搬进 lib/logic（impl 经此模块取 CheckForUpdates），mock 打在新路径上。
jest.mock('@/lib/logic/updates/check-for-updates', () => ({
    CheckForUpdates: {check: (...args: unknown[]) => mockCheckForUpdates(...args)},
}));

jest.mock('@/components/updates/UpdateCheckResultModal', () => ({
    UpdateCheckResultModal: (props: typeof modalProps & object) => {
        modalProps = props;
        return null;
    },
}));

// 确认弹窗桥替身：各用例不回填（用户没点）；「前往下载」用例手动回填 confirm。
const mockAppConfirm = jest.fn();
jest.mock('@/lib/app-confirm', () => ({
    AppConfirm: {confirm: (...args: unknown[]) => mockAppConfirm(...args)},
}));

jest.mock('react-native', () => ({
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
        mockSet.mockClear().mockResolvedValue(Result.ok(undefined));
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

        // 确认弹窗挂着不回填，拿到回填器后手动按「前往下载」（确认位）。
        let resolveConfirm!: (choice: 'confirm' | 'middle' | 'cancel' | null) => void;
        mockAppConfirm.mockImplementation(
            () =>
                new Promise(resolve => {
                    resolveConfirm = resolve;
                }),
        );

        act(() => {
            TestRenderer.create(<TestHost />);
        });
        await flushAutoCheck();

        // toast 的「查看」打开版本详情确认弹窗。
        const toastOptions = mockShowToast.mock.calls[0]?.[1];
        expect(toastOptions?.onAction).toBeInstanceOf(Function);
        act(() => {
            toastOptions?.onAction?.();
        });

        expect(mockAppConfirm).toHaveBeenCalledTimes(1);
        const request = mockAppConfirm.mock.calls[0]![0] as {
            title: string;
            cancel: {label: string};
            middle: {label: string};
            confirm: {label: string};
        };
        expect(request.title).toBe('发现新版本');
        expect(request.cancel.label).toBe('取消');
        expect(request.middle.label).toBe('稍后');
        expect(request.confirm.label).toBe('前往下载');

        const {Linking} = require('react-native');
        Linking.openURL.mockRejectedValueOnce(new Error('no browser'));
        await act(async () => {
            resolveConfirm('confirm');
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(Linking.openURL).toHaveBeenCalledWith('https://example.com');
        expect(mockShowToast).toHaveBeenCalledWith('无法打开链接：no browser', {kind: 'error'});
    });
});
