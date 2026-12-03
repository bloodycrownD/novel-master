/**
 * StorageConfigScreen 长任务取消入口（signal-abort-scope Step 14）。
 *
 * 断言：备份导出/导入在途出现「取消」入口、点击派发
 * `abortRegistry.abort(ABORT_KEY.backup('local'))`、取消终态静默复位且不弹
 * 错误 toast；数据清理（VACUUM 不可中断）全程不提供取消入口。
 *
 * 照 chat-config-screen-switch.test.tsx 的 TestRenderer 直测风格：ProfileMenuItem
 * mock 成带 testID 的可点击节点；注册表里装真实存储服务（取消走真实 AbortRegistry），
 * 备份 / 维护 / 日志的底层 namespace 换可控 promise 模拟 AbortError。
 */
import React from 'react';
import {Alert} from 'react-native';
import {readFileSync} from 'fs';
import {join} from 'path';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {ABORT_KEY, AbortError, AbortRegistryFactory} from '@novel-master/core/abort';
import {createStorageService} from '@/lib/service/storage/storage.service';
import {Services} from '@/lib/service/services';
import {StorageConfigScreen} from '@/screens/stack/StorageConfigScreen';

const mockShowToast = jest.fn();
const abortRegistry = AbortRegistryFactory.create();
let spyAbort = jest.spyOn(abortRegistry, 'abort');
const mockNavigate = jest.fn();
const mockRetry = jest.fn();
const mockExportDatabaseBackup = jest.fn();
const mockImportDatabaseBackup = jest.fn();
const mockRunDatabaseMaintenance = jest.fn();
const mockGetCloudSyncLocalStatus = jest.fn<() => Promise<unknown>>();
const mockExportMobileLogs = jest.fn();

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#fff',
            surface: '#f5f5f5',
            text: '#111',
            textSecondary: '#666',
            textTertiary: '#999',
            border: '#ddd',
            bgSecondary: '#eee',
            primary: '#007aff',
            danger: '#f00',
            warning: '#a60',
            warningMuted: '#fee',
            success: '#0a0',
        },
    }),
}))

jest.mock('@/theme/ThemeProvider', () => ({
    useTheme: () => ({
        tokens: {
            background: '#fff',
            surface: '#f5f5f5',
            text: '#111',
            textSecondary: '#666',
            textTertiary: '#999',
            border: '#ddd',
            bgSecondary: '#eee',
            primary: '#007aff',
            danger: '#f00',
            warning: '#a60',
            warningMuted: '#fee',
            success: '#0a0',
        },
    }),
}));

jest.mock('@/shell/providers/ToastHost', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

jest.mock('@/lib/service/storage/db-backup.service', () => ({
    createDbBackupService: () => ({exportViaPicker: () => mockExportDatabaseBackup(), importViaPicker: () => mockImportDatabaseBackup()}),
}));

// 维护成员的实现就在存储服务里：桩打在它的下游（core 维护链、库文件体积采样、仓储）上。
jest.mock('@novel-master/core', () => ({
    DbMaintenance: {create: () => ({getStorageStats: async () => ({reclaimableBytes: 1024}), runDatabaseMaintenance: (...args: unknown[]) => mockRunDatabaseMaintenance(...args)})},
}));
jest.mock('@/db/db-file-path', () => ({MobileDatabaseFilePath: {resolve: async () => '/db/novel_master'}}));
jest.mock('@/lib/repository/repositories', () => ({Repositories: {get: () => ({fileIo: {blobFs: () => ({stat: async () => ({size: '2048'})})}})}}));

jest.mock('@/lib/service/storage/log-export', () => ({LogExport: {export: () => mockExportMobileLogs()}}));

jest.mock('@/lib/service/cloud-sync/cloud-sync-config.store', () => ({
    createCloudSyncConfigStore: () => ({getLocalStatus: () => mockGetCloudSyncLocalStatus()}),
}));

jest.mock('@/runtime/novel-master-context', () => ({
    useNovelMaster: () => ({retry: mockRetry}),
}));

jest.mock('@react-navigation/native', () => ({
    useFocusEffect: () => undefined,
    useNavigation: () => ({navigate: mockNavigate}),
}));

jest.mock('@/lib/manager/agent-activity', () => ({
    agentActivity: {isActive: () => false, subscribe: () => () => undefined},
}));

jest.mock('@/components/profile/ProfileStatusCard', () => ({
    ProfileStatusCard: () => null,
}));

jest.mock('@/components/profile/ProfileMenuItem', () => {
    const mockReact = require('react');
    const {Pressable} = require('react-native');
    return {
        ProfileMenuItem: (props: {label: string; value?: string; onPress: () => void}) =>
            mockReact.createElement(Pressable, {
                testID: `menu-${props.label}`,
                value: props.value,
                onPress: props.onPress,
            }),
    };
});

beforeEach(() => {
    jest.clearAllMocks();
    // afterEach 的 restoreAllMocks 会还原 spy，逐用例重新挂。
    spyAbort = jest.spyOn(abortRegistry, 'abort');
    Services.provide({
        storage: createStorageService({conn: {}, abortRegistry, kkv: {}, secretStore: {}} as never),
        cloudSync: {config: {getLocalStatus: () => mockGetCloudSyncLocalStatus()}},
    } as never);
    mockGetCloudSyncLocalStatus.mockResolvedValue({
        ok: true,
        value: {configured: false},
    });
});

afterEach(() => {
    Services.provide(null);
    jest.restoreAllMocks();
});

function renderScreen(): TestRenderer.ReactTestRenderer {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(<StorageConfigScreen />);
    });
    return renderer;
}

function pressMenuItem(renderer: TestRenderer.ReactTestRenderer, label: string): void {
    act(() => {
        renderer.root.findByProps({testID: `menu-${label}`}).props.onPress();
    });
}

/** 触发 Alert 二次确认里的指定按钮（导出无 Alert，导入/清理有）。 */
function confirmAlert(buttonText: string): void {
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
        buttons?.find(button => button.text === buttonText)?.onPress?.();
    });
}

describe('StorageConfigScreen 长任务取消入口 — Step 14', () => {
    it('导出数据库在途显示取消入口，点击调 backup("local") abort，取消后静默复位', async () => {
        let rejectExport!: (error: unknown) => void;
        mockExportDatabaseBackup.mockImplementation(
            () =>
                new Promise((_resolve, reject) => {
                    rejectExport = reject;
                }),
        );

        const renderer = renderScreen();
        pressMenuItem(renderer, '导出数据库');
        expect(mockExportDatabaseBackup).toHaveBeenCalledTimes(1);

        const cancel = renderer.root.findByProps({testID: 'menu-取消'});
        expect(cancel.props.value).toBe('导出数据库');
        act(() => {
            cancel.props.onPress();
        });
        expect(spyAbort).toHaveBeenCalledTimes(1);
        expect(spyAbort).toHaveBeenCalledWith(ABORT_KEY.backup('local'));

        await act(async () => {
            rejectExport(AbortError.create());
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(renderer.root.findAllByProps({testID: 'menu-取消'})).toHaveLength(0);
        expect(renderer.root.findByProps({testID: 'menu-导出数据库'}).props.value).toBe('分享备份文件');
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('导入数据库在途同样可取消，取消不弹错误提示', async () => {
        let rejectImport!: (error: unknown) => void;
        mockImportDatabaseBackup.mockImplementation(
            () =>
                new Promise((_resolve, reject) => {
                    rejectImport = reject;
                }),
        );
        confirmAlert('继续选择文件');

        const renderer = renderScreen();
        pressMenuItem(renderer, '导入数据库');
        expect(mockImportDatabaseBackup).toHaveBeenCalledTimes(1);

        const cancel = renderer.root.findByProps({testID: 'menu-取消'});
        expect(cancel.props.value).toBe('导入数据库');
        act(() => {
            cancel.props.onPress();
        });
        expect(spyAbort).toHaveBeenCalledWith(ABORT_KEY.backup('local'));

        await act(async () => {
            rejectImport(AbortError.create());
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(renderer.root.findAllByProps({testID: 'menu-取消'})).toHaveLength(0);
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('数据清理在途不提供取消入口（VACUUM 不可中断）', async () => {
        let resolveCleanup!: (value: unknown) => void;
        mockRunDatabaseMaintenance.mockImplementation(
            () =>
                new Promise(resolve => {
                    resolveCleanup = resolve;
                }),
        );
        confirmAlert('开始清理');

        const renderer = renderScreen();
        pressMenuItem(renderer, '数据清理');
        // run 先采样库体积（await stat）再进 core 维护链，要等微任务跑完。
        await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(mockRunDatabaseMaintenance).toHaveBeenCalledTimes(1);
        // backupBusy 为空：清理在途不出现任何取消入口。
        expect(renderer.root.findAllByProps({testID: 'menu-取消'})).toHaveLength(0);

        await act(async () => {
            resolveCleanup({ok: true, value: {beforeBytes: 2048, afterBytes: 1024}});
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(spyAbort).not.toHaveBeenCalled();
        expect(renderer.root.findAllByProps({testID: 'menu-取消'})).toHaveLength(0);
    });

    it('取消入口文案走 settings.long_task.cancel descriptor（双端共享同一 key）', () => {
        const source = readFileSync(join(__dirname, '../src/screens/stack/StorageConfigScreen.tsx'), 'utf8');
        expect(source).toMatch(/settingsTranslator\(\{key: 'settings\.long_task\.cancel'\}\)/);
    });
});
