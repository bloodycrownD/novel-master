/**
 * vfs_revision.ref_count 存量泄漏对账（absolute reconcile）。
 *
 * ## 为什么需要它
 * 历史删除链（checkpoint 批量删除先读指针再逐组 IN 递减）对同一 (entry_id, version)
 * 在 IN 列表里出现多次时 SQLite 只更新一次，ref_count 长期偏高——revision 降不到 0、
 * 永不被回收（存储泄漏，不丢数据；真机副本实测 7905 行里 1838 行不符）。
 * {@link RevisionRefCount.repair} 的 floor 通道只上调不下调（泄漏可检测、误删不可恢复），
 * 偏高泄漏只能报告不能回收；本模块补「绝对值重置」这一半：把不符行的 ref_count
 * 一次重置为真实持有数。
 *
 * ## 三类真实持有方（期望值 = 三者之和，见 vfs-revision.mapper.xml reconcileRefCountSelect）
 * ① checkpoint 指针：message_checkpoint_file 每行算 1（按 (entry_id, revision_version) 对齐）；
 * ② 活头引用：vfs_entry entry_kind='file' 且 head_version 命中该行算 1；
 * ③ 墓碑停放引用：deleted + content_hash IS NULL 且没有任何 entry 指向该版本算 1
 *    ——「被删 entry 的活头引用停放在墓碑行」，按设计永久 +1（purge 也收不走）。
 *
 * ## 模型完备性（下调安全性依据）
 * 代码审计三类之外无库内持久持有方：read 引用已随 E1 退役（revision-ref-count.ts
 * 模块头）；backfill-missing-revision 的 active 修复行，其持有即 checkpoint 指针本身，
 * 被条件①涵盖；backfill 的 deleted 分支即条件③。真机副本全库 deficit=0
 * （期望>实际的行不存在），绝对值重置不丢任何真实引用。detect 把 excess/deficit
 * 报进 registry 日志：若某台设备 deficit 异常大（模型外持有方存在），先人工核查再放行。
 *
 * 幂等：对账后全部行 ref_count == 期望值，detect 返回 needsRepair=false。
 *
 * @module domain/vfs/logic/ref-count-reconcile
 */

import type { TdbcConnection } from "@/infra/tdbc/ports/connection.port.js";
import { AppError } from "@/errors/app-error.js";
import { Result } from "@/errors/either.js";
import { SqliteVfsRevisionRepository } from "@/domain/vfs/repositories/impl/sqlite-vfs-revision.repository.js";
import { VfsRevisionSql } from "@/infra/sql-template/generated/vfs_revision.mapper.generated.js";
import type { IntegrityRepairDetection, IntegrityRepairOperation } from "@/service/integrity-repair.js";

const VFS_REF_COUNT_RECONCILE_NAME = "vfs-ref-count-reconcile";

export const RefCountReconcile = {
    /** 构造 ref_count 对账修复操作（bootstrap 启动期无条件注册）。 */
    create: (conn: TdbcConnection): IntegrityRepairOperation => {
        return {
            name: VFS_REF_COUNT_RECONCILE_NAME,
            kind: "repair",
            async detect(): Promise<Result<IntegrityRepairDetection, AppError>> {
                // 只读对账扫描（SELECT 不写；语句无参静态，直接 conn.query）。查询异常
                // 直接上抛交 registry（integrity-repair.ts）保守按「需要修复」处理并挂
                // 报告，绝不吞错伪装健康。
                const rows = await conn.query<{ n: number; excess: number; deficit: number }>(VfsRevisionSql.reconcileRefCountSelect);
                const row = rows[0]!;
                return Result.ok({
                    needsRepair: Number(row.n) > 0,
                    details: `ref_count 与三类持有方期望不符 ${Number(row.n)} 行：偏高总量 ${Number(row.excess)}（泄漏可回收）、偏低总量 ${Number(row.deficit)}（引用缺失）`,
                });
            },
            async repair(): Promise<Result<void, AppError>> {
                await new SqliteVfsRevisionRepository(conn).reconcileRefCount();
                return Result.ok(undefined);
            },
        };
    },
} as const;
