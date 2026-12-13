/**
 * 完整性修复族的同步纯类型（checkpoint / provider 修复共用）。
 *
 * 操作契约 `IntegrityRepairOperation` 的 `detect` / `repair` 是 DB / 文件系统访问，
 * 返回 Promise 的函数成员不进模型层（repo-as-parameter 规则二），接口随消费它的
 * 注册表住 `domain/manager/message-checkpoint/integrity-repair.manager`；本文件只留
 * 没有异步成员的检测结果与兜底种类。
 *
 * @module domain/model/message-checkpoint/integrity-repair-operation
 */

/** 兜底种类：修复 / 重命名引用迁移 / 补缺。 */
export type IntegrityRepairKind = "repair" | "rename" | "backfill";

/** detect 阶段的检测结果。 */
export interface IntegrityRepairDetection {
    /** 是否需要执行 repair。 */
    readonly needsRepair: boolean;
    /** 人类可读的细节，用于报告和日志，不参与调度逻辑。 */
    readonly details?: string;
}
