/**
 * 数据库维护（数据清理）服务：存储统计 + 缓存 GC/checkpoint/VACUUM 维护链路。
 *
 * 各端后台搬运任务均已删除；历史库残留的失败兜底标记已无
 * 消费方，手动「数据清理」也不再顺带清标记（见
 * `runDatabaseMaintenance`）。
 *
 * @module domain/manager/maintenance/db-maintenance.service
 */

import { Concurrency } from "@/api/common/concurrency.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import { SqliteDbMaintenanceRepository } from "@/internal/domain/repo/db-maintenance/impl/sqlite-db-maintenance.repository.js";
import { SqliteSessionKkvRepository } from "@/internal/domain/repo/session-kkv/impl/sqlite-session-kkv.repository.js";
import type { DatabaseMaintenanceResult, DbMaintenanceService, StorageStats } from "@/internal/infra/db-maintenance/db-maintenance.port.js";

/**
 * 数据库维护服务（原对象字面量与 `create(conn)` 工厂补成类，对象装配红线
 * 「不许工厂函数造对象」；开事务与取仓储经内部行 repos——红线「管理器不碰
 * 连接」，连接级维护语句住 SqliteDbMaintenanceRepository，事务入口迁移）。
 */
export class DbMaintenance implements DbMaintenanceService {
    /** 事务入口（红线「管理器不碰连接」）：维护语句与统计读取经内部行 repos 取仓储。 */
    private get repos() { return CoreInternal.get("repos"); }

    /** 只读 PRAGMA，随时可调（统计采样与取值逻辑在 SqliteDbMaintenanceRepository.readStorageStats）。 */
    async getStorageStats(): Promise<StorageStats> {
        return this.repos.get(SqliteDbMaintenanceRepository).readStorageStats();
    }

    /**
   * 顺序执行「技能注册表孤儿行清理 → 缓存 GC → 防御性 checkpoint → VACUUM」。
   * VACUUM **必须事务外直调 conn**（SQLite 原生拒绝事务内
   * VACUUM，包 transaction 反而制造误用面），也不得与其它语句组合进
   * 批量执行——每步单独 await，出错即中止并透传错误。
   */
    async runDatabaseMaintenance(): Promise<DatabaseMaintenanceResult> {
        // 1. 技能注册表孤儿行清理：目录里已消失技能 / 已不存在范围的开关行
        //    （SkillRegisterGc，只删行不动 enabled；无孤儿零写入）。
        await CoreInternal.get("skillRegisterGc").purgeOrphanRows();

        // 2. 缓存 GC：回收无 entry 引用行的 session_file_cache_blob
        //    （语句单点在 SqliteSessionKkvRepository.deleteOrphanBlobs，手动链直调
        //    同一条）。删除释放的页挂 freelist，因此 before 采样放在 GC 之后，
        //    让 reclaimedBytes 把 GC 的产出也计入（口径见 port 注释）。
        await this.repos.get(SqliteSessionKkvRepository).deleteOrphanBlobs();

        const before = await this.repos.get(SqliteDbMaintenanceRepository).readStorageStats();

        // 3. 防御性 WAL checkpoint：WAL 模式下先把 -wal 日志并回主文件再
        //    VACUUM；双端默认 DELETE journal 下为 no-op（照双端
        //    checkpoint*Database 备份先例）。
        await this.repos.get(SqliteDbMaintenanceRepository).walCheckpointFull();

        // 4. VACUUM：重建库文件，把 freelist 页归还文件系统。事务外
        //    直调，不得包 transaction（见方法头注释）。
        await this.repos.get(SqliteDbMaintenanceRepository).vacuum();

        const after = await this.repos.get(SqliteDbMaintenanceRepository).readStorageStats();

        return {
            before,
            after,
            reclaimedBytes: Math.max(0, before.reclaimableBytes - after.reclaimableBytes),
        };
    }

    /**
   * 启动期收尾的维护链路（会话级去重版）。
   *
   * 与 {@link DbMaintenanceService.runDatabaseMaintenance} 走同一条链路
   * （缓存 GC → checkpoint → VACUUM），区别只在于**同一进程内只真跑一次**：
   * 首个调用者执行并置标记，其余调用直接短路返回 null。标记在执行前置，
   * 避免并发调用叠加出多次 VACUUM；VACUUM 失败也不回滚标记——失败不影响
   * 正确性（数据已落好，页由后续手动「数据清理」或下次启动归还）。
   *
   * @returns 实际执行的维护结果；已跑过时返回 null（表示本进程跳过）。
   */
    async runStartupOnce(): Promise<DatabaseMaintenanceResult | null> {
        if (startupMaintenanceBusy.isBusy()) {
            return null;
        }
        startupMaintenanceBusy.set(true);
        return await this.runDatabaseMaintenance();
    }
}

/**
 * 进程级「维护链路已跑过」忙碌旗（一次置位、永不复位的闩锁）。
 *
 * @remarks 启动期后台任务完成后会触发一次 VACUUM；同一进程内多个任务叠加
 * 时不应反复全库 VACUUM。手动「数据清理」走 {@link
 * DbMaintenanceService.runDatabaseMaintenance}，**不受**本标记约束——用户
 * 显式点击必须永远真执行。
 */
const startupMaintenanceBusy = Concurrency.createBusyFlag();
