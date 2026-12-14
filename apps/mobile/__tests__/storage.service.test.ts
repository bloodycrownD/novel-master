/**
 * 存储服务的最小用例：备份成员为 dbBackupManager 登记行实例（storage 不自造，
 * R10/R11 后取消随核心维护服务走 maintenanceRepository 通道），日志导出成员为
 * logExport 登记行实例（维护成员的实现就在存储服务里，见 db-maintenance.service.test.ts）。
 * 服务零参构造后依赖全经登记表现取：行替身以条目登记（条目优先于行）。
 */
import {ABORT_KEY} from '@novel-master/core/model/abort';
import {BACKUP_RUN_ID} from '@/lib/manager/db-backup.manager';
import {DefaultStorageService} from '@/lib/service/storage/impl/storage.service';
import {Container} from '@/lib/container';

const mockExport = jest.fn();

describe('storage.service', () => {
    const backup = {exportViaPicker: jest.fn(), importViaPicker: jest.fn()};
    const logExport = {export: () => mockExport()};
    const maintenanceRepository = {cancelBackup: jest.fn()};
    Container.register('dbBackupManager', backup as never);
    Container.register('logExportManager', logExport as never);
    Container.register('maintenanceRepository', maintenanceRepository as never);
    const storage = new DefaultStorageService();

    beforeEach(() => jest.clearAllMocks());

    it('备份与日志导出成员都是登记行实例（storage 不自造），页面调用不收参数', async () => {
        const onRebootstrap = jest.fn();
        expect(storage.backup).toBe(backup); // 登记行实例直出，不跨域引 impl
        expect(storage.logExport).toBe(logExport);
        await storage.backup.exportViaPicker();
        await storage.backup.importViaPicker(onRebootstrap);
        await storage.logExport.export();
        expect(backup.exportViaPicker).toHaveBeenCalledWith();
        expect(backup.importViaPicker).toHaveBeenCalledWith(onRebootstrap);
        expect(mockExport).toHaveBeenCalledWith();
    });

    it('cancelBackup 沿 maintenanceRepository 派发 backup("local") 的核心取消（runId 与核心键空间配对）', () => {
        storage.cancelBackup();
        expect(maintenanceRepository.cancelBackup).toHaveBeenCalledWith(BACKUP_RUN_ID);
        expect(ABORT_KEY.backup(BACKUP_RUN_ID)).toBe(`backup:${BACKUP_RUN_ID}`); // 核心入口以同键登记取消 scope，runId 配对约定不漂
    });
});
