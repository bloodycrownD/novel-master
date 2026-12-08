/**
 * StorageConfigScreen 长任务取消入口（signal-abort-scope Step 14）。
 *
 * 断言：备份导出/导入在途出现「取消」行、点击调 `storage.cancelBackup()`
 * 并派发 `abortRegistry.abort(ABORT_KEY.backup('local'))`、取消终态静默复位且
 * 不弹错误 toast；数据清理（VACUUM 不可中断）全程不提供取消入口。
 *
 * 照 chat-config-screen-switch.test.tsx 的 TestRenderer 直测风格：行组件不
 * mock，按 testID 找行节点；注册表里装真实存储服务（取消走真实 AbortRegistry），
 * 备份 / 维护 / 日志的底层 namespace 换可控 promise 模拟 AbortError。
 */
import React from 'react';
import {readFileSync} from 'fs';
import {join} from 'path';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {ABORT_KEY} from '@novel-master/core/model/abort';
import {AbortError} from '@novel-master/core/common';
import {AbortRegistryFactory} from '@novel-master/core/factory';
import {createStorageService} from '@/lib/service/storage/impl/storage.service';
import {Services} from '@/lib/service/services';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {StorageConfigScreen} from '@/screens/storage/StorageConfigScreen';

const TOKENS = {
    background: '#fff',
    surface: '#f5f5f5',
    text: '#111',
    textSecondary: '#666',
    textTertiary: '#999',
    border: '#ddd',
    borderLight: '#eee',
    bgSecondary: '#eee',
    primary: '#007aff',
    danger: '#f00',
    warning: '#a60',
    warningMuted: '#fee',
    success: '#0a0',
};

const mockShowToast = jest.fn();
const abortRegistry = AbortRegistryFactory.create();
let spyAbort = jest.spyOn(abortRegistry, 'abort');
const mockRetry = jest.fn();
const mockExportDatabaseBackup = jest.fn();
const mockImportDatabaseBackup = jest.fn();
const mockRunDatabaseMaintenance = jest.fn();
const mockGetCloudSyncLocalStatus = jest.fn<() => Promise<unknown>>();
const mockExportMobileLogs = jest.fn();

jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));

jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

jest.mock('@/lib/service/storage/impl/db-backup.service', () => ({
    createDbBackupService: () => ({exportViaPicker: () => mockExportDatabaseBackup(), importViaPicker: () => mockImportDatabaseBackup()}),
}));

// 维护成员的实现就在存储服务里：桩打在它的下游（core 维护链、库文件体积采样、仓储）上。
jest.mock('@novel-master/core/service/maintenance', () => ({
    MaintenanceService: {storageStats: async () => ({reclaimableBytes: 1024}), runMaintenance: (...args: unknown[]) => mockRunDatabaseMaintenance(...args)},
}));
jest.mock('@/lib/infra/db/db-file-path', () => ({MobileDatabaseFilePath: {resolve: async () => '/db/novel_master'}}));
jest.mock('@/lib/repository/repositories', () => ({Repositories: {get: () => ({fileIo: {blobFs: () => ({stat: async () => ({size: '2048'})})}})}}));

jest.mock('@/lib/service/storage/impl/log-export', () => ({LogExport: {export: () => mockExportMobileLogs()}}));

jest.mock('@/lib/service/cloud-sync/impl/cloud-sync-config.service', () => ({
    createCloudSyncConfigStore: () => ({getLocalStatus: () => mockGetCloudSyncLocalStatus()}),
}));

jest.mock('@/components/app/novel-master-context', () => ({
    useNovelMaster: () => ({retry: mockRetry}),
}));

jest.mock('@react-navigation/native', () => ({
    useFocusEffect: () => undefined,
    useNavigation: () => ({navigate: jest.fn()}),
}));

// SettingsPage 读安全区给底部留白；测试没有 SafeAreaProvider，给零边距。
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 0, right: 0, bottom: 0, left: 0})}));

// 确认弹窗桥替身：按需切「确认」收场（导出无确认框，导入/清理有）。
const mockAppConfirm = jest.fn();
jest.mock('@/lib/app-confirm', () => ({AppConfirm: {confirm: (...args: unknown[]) => mockAppConfirm(...args)}}));

/** 确认弹窗自动按「确认」收场（导入 / 清理的下游链路靠它接通）。 */
function autoConfirm(): void {
    mockAppConfirm.mockResolvedValue('confirm');
}

beforeEach(() => {
    jest.clearAllMocks();
    // afterEach 的 restoreAllMocks 会还原 spy，逐用例重新挂。
    spyAbort = jest.spyOn(abortRegistry, 'abort');
    mockAppConfirm.mockResolvedValue(null);
    Services.provide({
        storage: createStorageService({conn: {}, abortRegistry, kkv: {}, secretStore: {}} as never),
        cloudSync: {config: {getLocalStatus: () => mockGetCloudSyncLocalStatus()}},
        // agentActivity 窄口（service-set.port 的 isActive/subscribe）：agent 不活跃替身，
        // 与片6 收编前 @/lib/manager/agent-activity 的直引 mock 同形状。
        agentActivity: {isActive: () => false, subscribe: () => () => undefined},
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

/** 最外层带该 testID 的节点（行组件实例，props 里有 value / title）。 */
function rowOf(renderer: TestRenderer.ReactTestRenderer, testID: string): TestRenderer.ReactTestInstance {
    const nodes = renderer.root.findAll(node => node.props && node.props.testID === testID);
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0];
}

function press(renderer: TestRenderer.ReactTestRenderer, testID: string): void {
    act(() => {
        rowOf(renderer, testID).props.onPress();
    });
}

describe('StorageConfigScreen 长任务取消入口 — Step 14', () => {
    it('导出数据库在途显示取消行，点击调 storage.cancelBackup() 与 backup("local") abort，取消后静默复位', async () => {
        let rejectExport!: (error: unknown) => void;
        mockExportDatabaseBackup.mockImplementation(
            () =>
                new Promise((_resolve, reject) => {
                    rejectExport = reject;
                }),
        );
        const spyCancelBackup = jest.spyOn(Services.get().storage, 'cancelBackup');

        const renderer = renderScreen();
        // 备份未在途：没有取消行。
        expect(renderer.root.findAll(node => node.props.testID === 'storage-cancel-backup')).toHaveLength(0);
        press(renderer, 'storage-export-db');
        expect(mockExportDatabaseBackup).toHaveBeenCalledTimes(1);

        // 取消行随导出在途出现，导出行同时显示「处理中」。
        expect(rowOf(renderer, 'storage-cancel-backup').props.title).toBe('取消');
        expect(rowOf(renderer, 'storage-export-db').props.value).toBe('处理中…');
        press(renderer, 'storage-cancel-backup');
        expect(spyCancelBackup).toHaveBeenCalledTimes(1);
        expect(spyAbort).toHaveBeenCalledTimes(1);
        expect(spyAbort).toHaveBeenCalledWith(ABORT_KEY.backup('local'));

        await act(async () => {
            rejectExport(AbortError.create());
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(renderer.root.findAll(node => node.props.testID === 'storage-cancel-backup')).toHaveLength(0);
        expect(rowOf(renderer, 'storage-export-db').props.value).toBe('分享备份文件');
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
        autoConfirm();

        const renderer = renderScreen();
        press(renderer, 'storage-import-db');
        // 确认弹窗按 promise 回填：等「确认 → 继续选择文件」这段微任务跑完。
        await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(mockImportDatabaseBackup).toHaveBeenCalledTimes(1);

        expect(rowOf(renderer, 'storage-cancel-backup').props.title).toBe('取消');
        press(renderer, 'storage-cancel-backup');
        expect(spyAbort).toHaveBeenCalledWith(ABORT_KEY.backup('local'));

        await act(async () => {
            rejectImport(AbortError.create());
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(renderer.root.findAll(node => node.props.testID === 'storage-cancel-backup')).toHaveLength(0);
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
        autoConfirm();

        const renderer = renderScreen();
        press(renderer, 'storage-cleanup');
        // 确认回填 + run 先采样库体积（await stat）再进 core 维护链，要等微任务跑完。
        await act(async () => {
            for (let i = 0; i < 6; i++) {
                await Promise.resolve();
            }
        });
        expect(mockRunDatabaseMaintenance).toHaveBeenCalledTimes(1);
        // backupBusy 为空：清理在途不出现任何取消入口。
        expect(renderer.root.findAll(node => node.props.testID === 'storage-cancel-backup')).toHaveLength(0);

        await act(async () => {
            resolveCleanup({ok: true, value: {beforeBytes: 2048, afterBytes: 1024}});
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(spyAbort).not.toHaveBeenCalled();
        expect(renderer.root.findAll(node => node.props.testID === 'storage-cancel-backup')).toHaveLength(0);
    });

    it('取消行文案走 settings.long_task.cancel descriptor（双端共享同一 key）', () => {
        const source = readFileSync(join(__dirname, '../src/screens/storage/StorageConfigScreen.tsx'), 'utf8');
        expect(source).toMatch(/settingsTranslator\(\{key: 'settings\.long_task\.cancel'\}\)/);
    });

    it('页面根是 SettingsPage（testID storage-config），存储空间卡与四个动作行在场', () => {
        const renderer = renderScreen();
        expect(renderer.root.findAllByType(SettingsPage).map(node => node.props.testID)).toEqual(['storage-config']);
        for (const testID of ['storage-cleanup', 'storage-export-db', 'storage-export-logs', 'storage-import-db']) {
            expect(renderer.root.findAll(node => node.props.testID === testID).length).toBeGreaterThanOrEqual(1);
        }
        expect(renderer.root.findAll(node => node.props.title === '存储空间').length).toBeGreaterThanOrEqual(1);
    });
});
