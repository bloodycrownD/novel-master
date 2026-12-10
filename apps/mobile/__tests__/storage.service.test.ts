/**
 * 存储服务的最小用例：备份成员为 dbBackup 登记行注入的同一实例（不再由本服务构造，
 * R10/R11 后取消随核心维护服务走 maintenanceRepo 通道），日志导出成员以同一份 deps
 * 构造（维护成员的实现就在存储服务里，见 db-maintenance.service.test.ts）。
 */
import {ABORT_KEY} from '@novel-master/core/model/abort';
import {BACKUP_RUN_ID} from '@/lib/service/storage/impl/db-backup.service';
import {DefaultStorageService} from '@/lib/service/storage/impl/storage.service';

const mockExport = jest.fn();

jest.mock('@/lib/service/storage/impl/log-export', () => ({LogExport: class { deps: unknown; constructor(deps: unknown) { this.deps = deps; } export = () => mockExport(this.deps); }}));
describe('storage.service', () => {
    const backup = {exportViaPicker: jest.fn(), importViaPicker: jest.fn()};
    const deps = {conn: {tag: 'conn'}, maintenanceRepo: {cancelBackup: jest.fn()}, fileIoRepo: {tag: 'fileIo'}, documentIoRepo: {tag: 'documentIo'}, dbBackup: backup};
    const storage = new DefaultStorageService(deps as never);

    beforeEach(() => jest.clearAllMocks());

    it('备份成员是 deps 注入的 dbBackup 行实例，日志导出构造自同一份 deps，页面调用不收参数', async () => {
        const onRebootstrap = jest.fn();
        expect(storage.backup).toBe(deps.dbBackup); // 登记行实例直入 deps，不跨域引 impl
        await storage.backup.exportViaPicker();
        await storage.backup.importViaPicker(onRebootstrap);
        await storage.logExport.export();
        expect(backup.exportViaPicker).toHaveBeenCalledWith();
        expect(backup.importViaPicker).toHaveBeenCalledWith(onRebootstrap);
        expect(mockExport).toHaveBeenCalledWith(deps);
    });

    it('cancelBackup 沿 maintenanceRepo 派发 backup("local") 的核心取消（runId 与核心键空间配对）', () => {
        storage.cancelBackup();
        expect(deps.maintenanceRepo.cancelBackup).toHaveBeenCalledWith(BACKUP_RUN_ID);
        expect(ABORT_KEY.backup(BACKUP_RUN_ID)).toBe(`backup:${BACKUP_RUN_ID}`); // 核心入口以同键登记取消 scope，runId 配对约定不漂
    });
});
