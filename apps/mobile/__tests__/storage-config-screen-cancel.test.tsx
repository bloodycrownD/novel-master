/**
 * StorageConfigScreen 长任务取消入口（signal-abort-scope Step 14；R10/R11 后取消
 * 派发随核心维护服务走 maintenanceRepository.cancelBackup 通道）。
 *
 * 断言：备份导出/导入在途出现「取消」行、点击调 `storage.cancelBackup()` 并沿
 * `maintenanceRepository.cancelBackup(BACKUP_RUN_ID)` 派发 backup("local") 的核心取消、
 * 取消终态静默复位且不弹错误 toast；数据清理（VACUUM 不可中断）全程不提供取消入口。
 *
 * 照 chat-config-screen-switch.test.tsx 的 TestRenderer 直测风格：行组件不
 * mock，按 testID 找行节点；注册表里装真实存储服务（备份成员 = deps 注入的
 * dbBackup 行假实例），维护/库文件采样的底层换可控 promise。
 */
import React from 'react';
import {readFileSync} from 'fs';
import {join} from 'path';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {ABORT_KEY} from '@novel-master/core/model/abort';
import {AbortError} from '@novel-master/core/common';
import {BACKUP_RUN_ID} from '@/lib/manager/db-backup.manager';
import {DefaultStorageService} from '@/lib/service/storage/impl/storage.service';
import {Container} from '@/lib/container';
import {fakeServices, resetFakeServices} from '../test-utils/fake-services';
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
const mockCancelBackup = jest.fn();
const mockRetry = jest.fn();
const mockExportDatabaseBackup = jest.fn();
const mockImportDatabaseBackup = jest.fn();
const mockRunDatabaseMaintenance = jest.fn();
const mockExportMobileLogs = jest.fn();

jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));

jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

// 屏幕已切登记表具名取件：registry mock 接 fake-services 槽（spec §10.1），用例内逐槽填替身。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

// 库文件体积采样与 core 维护链的触点都在 deps 假件上（维护事务链经 maintenanceRepository 仓储行，
// 取消派发 cancelBackup 同通道；备份成员 = deps 注入的 dbBackup 行假实例）。
const fakeBackup = {exportViaPicker: () => mockExportDatabaseBackup(), importViaPicker: () => mockImportDatabaseBackup()};
const maintenanceRepository = {storageStats: async () => ({reclaimableBytes: 1024}), runMaintenance: (...args: unknown[]) => mockRunDatabaseMaintenance(...args), cancelBackup: (...args: unknown[]) => mockCancelBackup(...args)};

jest.mock('@/lib/infra/db/db-file-path', () => ({MobileDatabaseFilePath: {resolve: async () => '/db/novel_master'}}));

jest.mock('@/lib/manager/log-export.manager', () => ({LogExportManager: class { export = () => mockExportMobileLogs(); }}));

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
const mockAppConfirm = jest.fn<(...args: unknown[]) => Promise<unknown>>();
jest.mock('@/lib/app-confirm', () => ({AppConfirm: {confirm: (...args: unknown[]) => mockAppConfirm(...args)}}));

/** 确认弹窗自动按「确认」收场（导入 / 清理的下游链路靠它接通）。 */
function autoConfirm(): void {
    mockAppConfirm.mockResolvedValue('confirm');
}

beforeEach(() => {
    jest.clearAllMocks();
    mockAppConfirm.mockResolvedValue(null);
    // 屏幕消费的槽按名填替身（对象装配后服务无构造参数，依赖拆槽）：storage 装真实
    // 存储服务（备份成员 = dbBackupManager 行假实例，取消沿 maintenanceRepository 通道派发），
    // conn / fileIoRepository / documentIoRepository 给字面量假件保住取值属性取件链。
    fakeServices('conn', {});
    fakeServices('maintenanceRepository', maintenanceRepository);
    fakeServices('fileIoRepository', {blobFs: () => ({stat: async () => ({size: '2048'})})});
    fakeServices('documentIoRepository', {});
    fakeServices('dbBackupManager', fakeBackup);
    fakeServices('storage', new DefaultStorageService());
    // agentActivity 窄口（service-set.port 的 isActive/subscribe）：agent 不活跃替身，
    // 与片6 收编前 @/lib/manager/agent-activity 的直引 mock 同形状。
    fakeServices('agentActivity', {isActive: () => false, subscribe: () => () => undefined});
});

afterEach(() => {
    resetFakeServices();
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
        const spyCancelBackup = jest.spyOn(Container.get('storage'), 'cancelBackup');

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
        expect(mockCancelBackup).toHaveBeenCalledTimes(1);
        expect(mockCancelBackup).toHaveBeenCalledWith(BACKUP_RUN_ID);
        // runId 与核心取消键空间配对（核心入口以 ABORT_KEY.backup(runId) 登记取消 scope）。
        expect(ABORT_KEY.backup(BACKUP_RUN_ID)).toBe(`backup:${BACKUP_RUN_ID}`);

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
        expect(mockCancelBackup).toHaveBeenCalledWith(BACKUP_RUN_ID);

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
        expect(mockCancelBackup).not.toHaveBeenCalled();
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
