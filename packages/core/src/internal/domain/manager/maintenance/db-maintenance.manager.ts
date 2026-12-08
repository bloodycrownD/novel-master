/**
 * 数据库维护（数据清理）服务：存储统计 + 缓存 GC/checkpoint/VACUUM 维护链路。
 *
 * 各端后台搬运任务已全部退役（消息正文解压/引用化回迁随 v1.5.40，blob 形态
 * 归一与 VFS 历史版本打包随 v1.5.41 第七轮）；历史库残留的失败兜底标记已无
 * 消费方（各任务入口均已退役），手动「数据清理」也不再顺带清标记（见
 * `runDatabaseMaintenance`）。
 *
 * @module domain/manager/maintenance/db-maintenance.service
 */

import { FileCacheGcTask } from "@/internal/domain/manager/maintenance/file-cache-gc.manager.js";
import { SkillRegisterGc } from "@/internal/domain/manager/maintenance/skill-register-gc.manager.js";
import { Concurrency } from "@/api/common/concurrency.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { DatabaseMaintenanceResult, DbMaintenanceService, StorageStats } from "@/internal/infra/db-maintenance/db-maintenance.port.js";

/**
 * 数据库维护服务装配与启动期维护入口。
 */
export const DbMaintenance = {
    /**
   * 采样当前存储统计。
   *
   * 三条 PRAGMA 均为无参数直读，照 `readSchemaBootVersion` 的
   * query 模式（PRAGMA 不能参数绑定，列为静态字符串无注入面）。
   */
    async readStorageStats(conn: TdbcConnection): Promise<StorageStats> {
        const pageCountRows = await conn.query<{ page_count: number }>("PRAGMA page_count");
        const pageSizeRows = await conn.query<{ page_size: number }>("PRAGMA page_size");
        const freelistRows = await conn.query<{ freelist_count: number }>("PRAGMA freelist_count");
        const pageCount = Number(pageCountRows[0]?.page_count ?? 0);
        const pageSize = Number(pageSizeRows[0]?.page_size ?? 0);
        const freelistPages = Number(freelistRows[0]?.freelist_count ?? 0);
        return {
            pageSize,
            pageCount,
            freelistPages,
            reclaimableBytes: freelistPages * pageSize,
        };
    },

    /**
   * 创建数据库维护服务。
   *
   * 两个入口共享同一条连接：
   * - `getStorageStats` 只读 PRAGMA，随时可调；
   * - `runDatabaseMaintenance` 顺序执行「技能注册表孤儿行清理 → 缓存 GC →
   *   防御性 checkpoint → VACUUM」。VACUUM **必须事务外直调 conn**（SQLite 原生拒绝事务内
   *   VACUUM，包 transaction 反而制造误用面），也不得与其它语句组合进
   *   批量执行——每步单独 await，出错即中止并透传错误。
   */
    create(conn: TdbcConnection): DbMaintenanceService {
        return {
            async getStorageStats(): Promise<StorageStats> {
                return DbMaintenance.readStorageStats(conn);
            },

            async runDatabaseMaintenance(): Promise<DatabaseMaintenanceResult> {
                // 1. 技能注册表孤儿行清理：目录里已消失技能 / 已不存在范围的开关行
                //    （SkillRegisterGc，只删行不动 enabled；无孤儿零写入）。
                await SkillRegisterGc.purgeOrphanRows(conn);

                // 2. 缓存 GC：回收无 entry 引用行的 session_file_cache_blob
                //    （语句单点在 maintenance 的 file-cache-gc 任务，手动链直调同一条）。
                //    删除释放的页挂 freelist，因此 before 采样放在 GC 之后，
                //    让 reclaimedBytes 把 GC 的产出也计入（口径见 port 注释）。
                await FileCacheGcTask.deleteOrphanBlobs(conn);

                const before = await DbMaintenance.readStorageStats(conn);

                // 3. 防御性 WAL checkpoint：WAL 模式下先把 -wal 日志并回主文件再
                //    VACUUM；双端默认 DELETE journal 下为 no-op（照双端
                //    checkpoint*Database 备份先例）。
                await conn.execute("PRAGMA wal_checkpoint(FULL)");

                // 4. VACUUM：重建库文件，把 freelist 页归还文件系统。事务外
                //    直调 conn，不得包 transaction（见方法头注释）。
                await conn.execute("VACUUM");

                const after = await DbMaintenance.readStorageStats(conn);

                return {
                    before,
                    after,
                    reclaimedBytes: Math.max(0, before.reclaimableBytes - after.reclaimableBytes),
                };
            },
        };
    },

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
    async runStartupOnce(conn: TdbcConnection): Promise<DatabaseMaintenanceResult | null> {
        if (startupMaintenanceBusy.isBusy()) {
            return null;
        }
        startupMaintenanceBusy.set(true);
        return await DbMaintenance.create(conn).runDatabaseMaintenance();
    },
} as const;

/**
 * 进程级「维护链路已跑过」忙碌旗（一次置位、永不复位的闩锁）。
 *
 * @remarks 启动期后台任务完成后会触发一次 VACUUM；同一进程内多个任务叠加
 * 时不应反复全库 VACUUM。手动「数据清理」走 {@link
 * DbMaintenanceService.runDatabaseMaintenance}，**不受**本标记约束——用户
 * 显式点击必须永远真执行。
 */
const startupMaintenanceBusy = Concurrency.createBusyFlag();
