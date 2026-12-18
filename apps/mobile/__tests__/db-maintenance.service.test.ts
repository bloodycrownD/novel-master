/**
 * db-maintenance.service（mobile）单测：T-DMM1 / T-DMM2。
 *
 * - T-DMM1：Agent 运行中沿核心入口守卫失败、错误键与中文文案经 Result.err 透传，
 *   错误后不再采后置体积；getStats 照常返回（读统计不拦）；
 *   正常路径 getStats 返回文件体积 + 可回收量，
 *   run 按序 stat → core 维护 → stat 返回前后体积。
 * - T-DMM2：core runDatabaseMaintenance 抛错时以 reject 语义上抛
 *   （可被调用方捕获），不吞错、错误后不再采后置体积。
 *
 * 守卫矩阵归属（R11 守卫进核心入口）：tracker 判活与 AGENT_BUSY 键由
 * core test/maintenance/maintenance-long-tasks.test.ts（T7）承接；mobile 侧
 * 照全模块 mock 版式断言失败 Outcome 的透传与体积采样收尾。
 *
 * 存量 blob 归一与 VFS 历史版本打包状态透传的用例（T-BB-S / cr-04 /
 * T-VP22）已随第七轮退役删除（v1.5.41 同批，任务本体一并出列）。
 *
 * 真机 RN 环境难入 Jest，照 db-backup.service.test.ts 的全模块 mock 版式。
 */
import {CoreServices} from '@novel-master/core/registry';
import {Container} from '@/lib/container';

const mockGetPath = jest.fn();
const mockStat = jest.fn();
const mockGetStorageStats = jest.fn();
const mockRunMaintenance = jest.fn();

const liveConn = {tag: 'live'};

jest.mock('@/lib/manager/db-backup.manager', () => ({BACKUP_RUN_ID: 'local'}));

jest.mock('@/lib/infra/db/db-file-path', () => ({
    MobileDatabaseFilePath: {resolve: (...args: unknown[]) => mockGetPath(...args)},
}));

const STORAGE_STATS = {
    pageSize: 4096,
    pageCount: 100,
    freelistPages: 10,
    reclaimableBytes: 40960,
};

const MAINTENANCE_RESULT = {
    before: STORAGE_STATS,
    after: {
        ...STORAGE_STATS,
        pageCount: 90,
        freelistPages: 0,
        reclaimableBytes: 0,
    },
    reclaimedBytes: 40960,
};

// core runMaintenance 返回 Outcome（completed/failed 二选一，storage.run 有不变量断言）。
const MAINTENANCE_OUTCOME = {kind: 'completed' as const, value: MAINTENANCE_RESULT};

describe('db-maintenance.service', () => {
    // 取消登记表已收进核心（R14：两端不再持有 registry）；维护仓储走真转调类
    //（core MaintenanceService 行登记假件——对象装配改道后 MaintenanceRepository 经
    // CoreServices.get('maintenanceService') 现取，条目优先命中本套件假件，断言面不变）。
    // 对象装配改道（原 new DefaultStorageService(deps).maintenance 直构）：conn /
    // fileIoRepository 登记进手机端登记表后取 storage 行。库文件体积采样走字面量假 fileIoRepository。
    const fileIoRepository = {blobFs: () => ({stat: (...args: unknown[]) => mockStat(...args)})};
    Container.register('conn', liveConn as never);
    Container.register('fileIoRepository', fileIoRepository as never);
    CoreServices.register('maintenanceService', {
        storageStats: (...args: unknown[]) => mockGetStorageStats(...args),
        runMaintenance: (...args: unknown[]) => mockRunMaintenance(...args),
    } as never);
    const maintenance = Container.get('storage').maintenance;

    beforeEach(() => {
        mockGetPath.mockReset().mockResolvedValue('/db/novel_master_vfs');
        mockStat.mockReset().mockResolvedValue({size: 1024});
        // 核心包 storageStats 口已收成 Result：假件照新端口契约返回 Result.ok。
        mockGetStorageStats.mockReset().mockResolvedValue({ok: true as const, value: STORAGE_STATS});
        mockRunMaintenance.mockReset().mockResolvedValue(MAINTENANCE_OUTCOME);
    });

    it('T-DMM1: getStats 读统计不拦，与桌面端一致', async () => {
        const stats = await maintenance.getStats();
        expect(stats.ok).toBe(true);
        // 对象装配拍板②：conn 不再过核心维护服务形参（核心侧经登记表 conn 条目自取），
        // 手机端→核心边界的新形态是无参直读；活连接的登记仍由上面 Container.register 兜住。
        expect(mockGetStorageStats).toHaveBeenCalledWith();
    });

    it('T-DMM1: Agent 运行中 run 沿核心守卫失败透传中文错误，错误后不再采后置体积', async () => {
        // R11 守卫进核心入口（tracker 判活 + AGENT_BUSY 键的矩阵在 core
        // maintenance-long-tasks.test.ts T7）：mobile 侧前置 stat 后调 core，
        // 断言 AGENT_BUSY 失败 Outcome 经 Result.err 透传且错误后不采后置体积。
        mockRunMaintenance.mockResolvedValue({kind: 'failed' as const, error: {message: 'Agent 运行中，请稍后再操作'}});

        // 四期签名：已知失败沿 Result.err 回传（中文文案在 detail），不再 reject。
        const result = await maintenance.run();
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.error.message).toMatch(/Agent 运行中/);
        }
        expect(mockRunMaintenance).toHaveBeenCalledTimes(1);
        expect(mockStat).toHaveBeenCalledTimes(1);
    });

    it('T-DMM1: getStats 正常路径返回文件体积与可回收量', async () => {
        mockStat.mockResolvedValue({size: 1048576});

        const stats = await maintenance.getStats();

        expect(mockStat).toHaveBeenCalledWith('/db/novel_master_vfs');
        // 对象装配拍板②：conn 不再过核心维护服务形参，新边界形态是无参直读。
        expect(mockGetStorageStats).toHaveBeenCalledWith();
        expect(mockGetStorageStats).toHaveBeenCalledTimes(1);
        // 四期签名：成功值在 Result.value 里。
        expect(stats).toEqual({
            ok: true,
            value: {
                fileBytes: 1048576,
                reclaimableBytes: 40960,
            },
        });
    });

    it('T-DMM1: run 正常路径 stat 前后各一次并返回前后体积', async () => {
        mockStat
            .mockResolvedValueOnce({size: 1048576})
            .mockResolvedValueOnce({size: 524288});

        const result = await maintenance.run();

        expect(mockRunMaintenance).toHaveBeenCalledTimes(1);
        // 对象装配拍板②：conn 不再过核心维护服务形参；mobile 无取消来源，opts 仍为 undefined。
        expect(mockRunMaintenance).toHaveBeenCalledWith(undefined);
        expect(mockStat).toHaveBeenCalledTimes(2);
        expect(result).toEqual({
            ok: true,
            value: {beforeBytes: 1048576, afterBytes: 524288},
        });
    });

    it('T-DMM2: core runDatabaseMaintenance 抛错时 reject 上抛（可被调用方捕获），不吞错', async () => {
        // 矩阵归属：spec T-DMM2 的「库仍可正常读写」由 SQLite VACUUM 原子性 +
        // core T-DM 系列（packages/core/test/infra/db-maintenance.test.ts）承接；
        // mobile 侧照 db-backup.service.test.ts 的全模块 mock 版式，不重复断言。
        mockRunMaintenance.mockRejectedValue(
            new Error('VACUUM failed: database is locked'),
        );
        mockStat
            .mockResolvedValueOnce({size: 1048576})
            .mockResolvedValue({size: 999999});

        // rejects.toThrow 本身证明错误以 reject 语义上抛且可被调用方捕获
        await expect(maintenance.run()).rejects.toThrow(
            /VACUUM failed/,
        );
        // 错误中止后不再采后置体积（stat 仅前置一次）
        expect(mockStat).toHaveBeenCalledTimes(1);
    });
});
