/**
 * 存储服务的最小用例：成员把 deps 绑到各底层 namespace，页面调用时不再传 runtime。
 */
import {ABORT_KEY, AbortRegistryFactory} from '@novel-master/core/abort';
import {createStorageService} from '@/lib/service/storage/storage.service';

const mockExportViaPicker = jest.fn();
const mockImportViaPicker = jest.fn();
const mockGetStats = jest.fn();
const mockRun = jest.fn();
const mockExport = jest.fn();
const mockGetLocalStatus = jest.fn();

jest.mock('@/lib/service/storage/db-backup.service', () => ({DbBackupService: {exportViaPicker: (...args: unknown[]) => mockExportViaPicker(...args), importViaPicker: (...args: unknown[]) => mockImportViaPicker(...args)}}));
jest.mock('@/lib/service/storage/db-maintenance.service', () => ({DbMaintenanceService: {getStats: (...args: unknown[]) => mockGetStats(...args), run: (...args: unknown[]) => mockRun(...args)}}));
jest.mock('@/lib/service/storage/log-export', () => ({LogExport: {export: () => mockExport()}}));
jest.mock('@/lib/service/cloud-sync/cloud-sync-config.store', () => ({CloudSyncConfigStore: {getLocalStatus: (...args: unknown[]) => mockGetLocalStatus(...args)}}));

describe('storage.service', () => {
    const abortRegistry = AbortRegistryFactory.create();
    const deps = {conn: {tag: 'conn'}, abortRegistry, kkv: {tag: 'kkv'}, secretStore: {tag: 'sksp'}};
    const storage = createStorageService(deps as never);

    beforeEach(() => jest.clearAllMocks());

    it('备份 / 维护成员不收参数，底层拿到的是同一个 deps', async () => {
        const onRebootstrap = jest.fn();
        await storage.backup.exportViaPicker();
        await storage.backup.importViaPicker(onRebootstrap);
        await storage.maintenance.getStats();
        await storage.maintenance.run();
        await storage.exportLogs();
        expect(mockExportViaPicker).toHaveBeenCalledWith(deps);
        expect(mockImportViaPicker).toHaveBeenCalledWith(deps, onRebootstrap);
        expect(mockGetStats).toHaveBeenCalledWith(deps);
        expect(mockRun).toHaveBeenCalledWith(deps);
        expect(mockExport).toHaveBeenCalledTimes(1);
    });

    it('cloudSyncLocalStatus 只把 kkv / secretStore 交给云同步配置读取', async () => {
        await storage.cloudSyncLocalStatus();
        expect(mockGetLocalStatus).toHaveBeenCalledWith({kkv: deps.kkv, secretStore: deps.secretStore});
    });

    it('cancelBackup 派发 backup("local") 的 abort', () => {
        const spyAbort = jest.spyOn(abortRegistry, 'abort');
        storage.cancelBackup();
        expect(spyAbort).toHaveBeenCalledWith(ABORT_KEY.backup('local'));
    });
});
