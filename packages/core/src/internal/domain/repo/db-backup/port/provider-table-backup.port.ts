import type { ProviderTableSnapshot } from "@/api/model/backup/provider-tables.js";

/**
 * 服务商三表（sksp_secrets / llm_provider / llm_saved_model）备份快照的读写端口。
 *
 * 整表读、清空、写回的表级 SQL 住各表所属仓储；本端口承载跨表编排——表顺序、
 * 单事务、ATTACH/DETACH。快照的服务级校验不住这里：它是 restore 的前置门，
 * 住导入管理器（事务外先校验，非法快照不进事务）。
 */
export interface ProviderTableBackupRepository {
    /** 从当前连接主库读取三张服务商表的全量行。 */
    dump(): Promise<ProviderTableSnapshot>;
    /** 在当前连接主库上按先子后父顺序清空三表（测试夹具隔离表状态的接缝）。 */
    scrub(): Promise<void>;
    /** ATTACH 指定路径的副本库，清空其中三张服务商表，再 DETACH（备份导出清副本）。 */
    scrubInDatabase(attachPath: string, alias: string): Promise<void>;
    /** 单事务内先清空主库三表，再按先父后子顺序写回快照（调用方须先在事务外完成快照校验）。 */
    restore(snapshot: ProviderTableSnapshot): Promise<void>;
}
