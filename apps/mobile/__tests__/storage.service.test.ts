/**
 * 存储服务的最小用例：备份成员由域工厂以同一份 deps 构造（维护成员的实现就在存储服务里，见 db-maintenance.service.test.ts）。
 */
import {ABORT_KEY} from '@novel-master/core/model/abort';
import {AbortRegistryFactory} from '@novel-master/core/factory';
import {createStorageService} from '@/lib/service/storage/impl/storage.service';

const mockExportViaPicker = jest.fn();
const mockImportViaPicker = jest.fn();
const mockExport = jest.fn();

jest.mock('@/lib/service/storage/impl/db-backup.service', () => ({createDbBackupService: (deps: unknown) => ({exportViaPicker: () => mockExportViaPicker(deps), importViaPicker: (onRebootstrap: unknown) => mockImportViaPicker(deps, onRebootstrap)})}));
jest.mock('@/lib/service/storage/impl/log-export', () => ({createLogExport: (deps: unknown) => ({export: () => mockExport(deps)})}));
describe('storage.service', () => {
    const abortRegistry = AbortRegistryFactory.create();
    const deps = {conn: {tag: 'conn'}, abortRegistry, fileIoRepo: {tag: 'fileIo'}, documentIoRepo: {tag: 'documentIo'}};
    const storage = createStorageService(deps as never);

    beforeEach(() => jest.clearAllMocks());

    it('备份成员构造自同一份 deps，页面调用不收参数', async () => {
        const onRebootstrap = jest.fn();
        await storage.backup.exportViaPicker();
        await storage.backup.importViaPicker(onRebootstrap);
        await storage.logExport.export();
        expect(mockExportViaPicker).toHaveBeenCalledWith(deps);
        expect(mockImportViaPicker).toHaveBeenCalledWith(deps, onRebootstrap);
        expect(mockExport).toHaveBeenCalledTimes(1);
    });


    it('cancelBackup 派发 backup("local") 的 abort', () => {
        const spyAbort = jest.spyOn(abortRegistry, 'abort');
        storage.cancelBackup();
        expect(spyAbort).toHaveBeenCalledWith(ABORT_KEY.backup('local'));
    });
});
