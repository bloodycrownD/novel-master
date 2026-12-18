/**
 * 数据库维护（数据清理）服务：存储统计 + 两条维护链路（启动链
 * {@link DbMaintenance.runStartupChain} 不清已软删数据；手动完整链
 * {@link DbMaintenance.runDatabaseMaintenance} 含「清理已软删数据」）。
 *
 * 各端后台搬运任务均已删除；历史库残留的失败兜底标记已无
 * 消费方，手动「数据清理」也不再顺带清标记（见
 * `runDatabaseMaintenance`）。
 *
 * @module domain/manager/maintenance/db-maintenance.service
 */

import { Concurrency } from "@/api/common/util/concurrency.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { SqliteDbMaintenanceRepository } from "@/internal/domain/repository/db-maintenance/impl/sqlite-db-maintenance.repository.js";
import { SqliteSessionKkvRepository } from "@/internal/domain/repository/session-kkv/impl/sqlite-session-kkv.repository.js";
import type { DatabaseMaintenanceResult, DbMaintenanceService, StorageStats } from "@/internal/infra/db-maintenance/db-maintenance.port.js";

/**
 * 数据库维护服务（原对象字面量与 `create(conn)` 工厂补成类，对象装配红线
 * 「不许工厂函数造对象」；开事务与取仓储经内部行 repos——红线「管理器不碰
 * 连接」，连接级维护语句住 SqliteDbMaintenanceRepository，事务入口迁移）。
 */
export class DbMaintenance implements DbMaintenanceService {
    /** 事务入口（红线「管理器不碰连接」）：维护语句与统计读取经内部行 repos 取仓储。 */
    private get repos() { return CoreContainer.get("repositoryManager"); }

    /** 只读 PRAGMA，随时可调（统计采样与取值逻辑在 SqliteDbMaintenanceRepository.readStorageStats）。 */
    async getStorageStats(): Promise<Result<StorageStats, AppError>> {
        return this.repos.get(SqliteDbMaintenanceRepository).readStorageStats();
    }

    /**
   * 启动维护链（项目删除/复制整改 §4 拆分）：顺序执行「技能注册表孤儿行清理
   * → 缓存 GC → 防御性 checkpoint → VACUUM」，即拆分前手动链的步骤原样。
   *
   * 与 {@link DbMaintenance.runDatabaseMaintenance} 的差别只在**不含「清理已
   * 软删数据」**——删除只做标记、数据留到用户手动点「数据清理」才真删，
   * 启动链若带上清理步就把「重启不再自动清」打破了（方案 §4）。
   */
    // nm-style: keep-public — 启动维护链本体：bootstrap/测试消费，与手动链路分开的公开入口。
    async runStartupChain(): Promise<Result<DatabaseMaintenanceResult, AppError>> {
        // 1. 技能注册表孤儿行清理：目录里已消失技能 / 已不存在范围的开关行
        //    （SkillRegisterGc，只删行不动 enabled；无孤儿零写入）。
        const purgedOrphans = await CoreContainer.get("skillRegisterGc").purgeOrphanRows();
        if (!purgedOrphans.ok) {
            return Result.err(purgedOrphans.error);
        }

        // 2. 缓存 GC：回收无 entry 引用行的 session_file_cache_blob
        //    （语句单点在 SqliteSessionKkvRepository.deleteOrphanBlobs，手动链直调
        //    同一条）。删除释放的页挂 freelist，因此 before 采样放在 GC 之后，
        //    让 reclaimedBytes 把 GC 的产出也计入（口径见 port 注释）。
        const removedBlobs = await this.repos.get(SqliteSessionKkvRepository).deleteOrphanBlobs();
        if (!removedBlobs.ok) {
            return Result.err(removedBlobs.error);
        }

        const beforeResult = await this.repos.get(SqliteDbMaintenanceRepository).readStorageStats();
        if (!beforeResult.ok) {
            return Result.err(beforeResult.error);
        }
        const before = beforeResult.value;

        // 3. 防御性 WAL checkpoint：WAL 模式下先把 -wal 日志并回主文件再
        //    VACUUM；双端默认 DELETE journal 下为 no-op（照双端
        //    checkpoint*Database 备份先例）。
        const checkpointed = await this.repos.get(SqliteDbMaintenanceRepository).walCheckpointFull();
        if (!checkpointed.ok) {
            return Result.err(checkpointed.error);
        }

        // 4. VACUUM：重建库文件，把 freelist 页归还文件系统。事务外
        //    直调，不得包 transaction（见方法头注释）。
        const vacuumed = await this.repos.get(SqliteDbMaintenanceRepository).vacuum();
        if (!vacuumed.ok) {
            return Result.err(vacuumed.error);
        }

        const afterResult = await this.repos.get(SqliteDbMaintenanceRepository).readStorageStats();
        if (!afterResult.ok) {
            return Result.err(afterResult.error);
        }
        const after = afterResult.value;

        return Result.ok({ before, after, reclaimedBytes: Math.max(0, before.reclaimableBytes - after.reclaimableBytes) });
    }

    /**
   * 顺序执行完整数据清理链（手动「数据清理」）：「技能注册表孤儿行清理 →
   * 清理已软删数据 → 缓存 GC → blob GC / 版本清理 / 检查点记录回收 →
   * 防御性 checkpoint → VACUUM」。VACUUM **必须事务外直调 conn**（SQLite
   * 原生拒绝事务内 VACUUM，包 transaction 反而制造误用面），也不得与其它
   * 语句组合进批量执行——每步单独 await，出错即中止并透传错误。
   */
    // nm-style: keep-public — 手动「数据清理」链本体：MaintenanceLongTasks 经登记行 dbMaintenance 单点调用，事务边界无法内联。
    async runDatabaseMaintenance(): Promise<Result<DatabaseMaintenanceResult, AppError>> {
        // 1. 技能注册表孤儿行清理：目录里已消失技能 / 已不存在范围的开关行
        //    （SkillRegisterGc，只删行不动 enabled；无孤儿零写入）。
        const purgedOrphans = await CoreContainer.get("skillRegisterGc").purgeOrphanRows();
        if (!purgedOrphans.ok) {
            return Result.err(purgedOrphans.error);
        }

        // 2. 清理已软删数据：软删标记过的项目与会话真删（PurgeDeletedSoft.runAll，
        //    返回删掉的项目数——本链不消费返回值，失败项保留软删标记下次再清）。
        const purgedDeleted = await CoreContainer.get("purgeDeletedSoft").runAll();
        if (!purgedDeleted.ok) {
            return Result.err(purgedDeleted.error);
        }

        // 3. before 采样：在「清理已软删数据」之后、其余清理步之前——软删数据
        //    真删释放的页此时已挂 freelist，reclaimedBytes 才能把这笔产出计入
        //    （口径见 port 注释）。
        const beforeResult = await this.repos.get(SqliteDbMaintenanceRepository).readStorageStats();
        if (!beforeResult.ok) {
            return Result.err(beforeResult.error);
        }
        const before = beforeResult.value;

        // 4. 缓存 GC：回收无 entry 引用行的 session_file_cache_blob
        //    （语句单点在 SqliteSessionKkvRepository.deleteOrphanBlobs，手动链直调
        //    同一条）。
        const removedBlobs = await this.repos.get(SqliteSessionKkvRepository).deleteOrphanBlobs();
        if (!removedBlobs.ok) {
            return Result.err(removedBlobs.error);
        }

        // 5. 三个维护任务逐个 await（行 blobGc / versionCleanup /
        //    checkpointRecordGc，项目删除/复制整改 §4 改直调行实例）：跑完再往
        //    下走，删出来的页才赶得上同一次 VACUUM 归还文件系统。batchBudget
        //    与调度器默认预算同值（只影响分批大小，不影响完成边界）。
        const blobGc = await CoreContainer.get("blobGcTask").run();
        if (!blobGc.ok) {
            return Result.err(blobGc.error);
        }
        const versionCleanup = await CoreContainer.get("versionCleanup").run({ batchBudget: 100 });
        if (!versionCleanup.ok) {
            return Result.err(versionCleanup.error);
        }
        const checkpointRecordGc = await CoreContainer.get("checkpointRecordGcTask").run();
        if (!checkpointRecordGc.ok) {
            return Result.err(checkpointRecordGc.error);
        }

        // 6. 防御性 WAL checkpoint：WAL 模式下先把 -wal 日志并回主文件再
        //    VACUUM；双端默认 DELETE journal 下为 no-op（照双端
        //    checkpoint*Database 备份先例）。
        const checkpointed = await this.repos.get(SqliteDbMaintenanceRepository).walCheckpointFull();
        if (!checkpointed.ok) {
            return Result.err(checkpointed.error);
        }

        // 7. VACUUM：重建库文件，把 freelist 页归还文件系统。事务外
        //    直调，不得包 transaction（见方法头注释）。
        const vacuumed = await this.repos.get(SqliteDbMaintenanceRepository).vacuum();
        if (!vacuumed.ok) {
            return Result.err(vacuumed.error);
        }

        const afterResult = await this.repos.get(SqliteDbMaintenanceRepository).readStorageStats();
        if (!afterResult.ok) {
            return Result.err(afterResult.error);
        }
        const after = afterResult.value;

        return Result.ok({ before, after, reclaimedBytes: Math.max(0, before.reclaimableBytes - after.reclaimableBytes) });
    }

    /**
   * 启动期收尾的维护链路（会话级去重版）。
   *
   * 走 {@link DbMaintenance.runStartupChain}（不含「清理已软删数据」的启动
   * 链），区别只在于**同一进程内只真跑一次**：首个调用者执行并置标记，其余
   * 调用直接短路返回 null。标记在执行前置，避免并发调用叠加出多次 VACUUM；
   * VACUUM 失败也不回滚标记——失败不影响正确性（数据已落好，页由后续手动
   * 「数据清理」或下次启动归还）。
   *
   * @returns 实际执行的维护结果；已跑过时返回 null（表示本进程跳过）。
   */
    // nm-style: keep-public — 启动维护链进程级闩锁入口：测试与启动装配消费，保留公开方法。
    async runStartupOnce(): Promise<Result<DatabaseMaintenanceResult | null, AppError>> {
        if (startupMaintenanceBusy.isBusy()) {
            return Result.ok(null);
        }
        startupMaintenanceBusy.set(true);
        return this.runStartupChain();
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
