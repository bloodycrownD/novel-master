/**
 * 完整性修复族的操作契约（checkpoint / provider 修复共用）。
 *
 * @module domain/model/message-checkpoint/integrity-repair-operation
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";

/** 兜底种类：修复 / 重命名引用迁移 / 补缺。 */
export type IntegrityRepairKind = "repair" | "rename" | "backfill";

/** detect 阶段的检测结果。 */
export interface IntegrityRepairDetection {
    /** 是否需要执行 repair。 */
    readonly needsRepair: boolean;
    /** 人类可读的细节，用于报告和日志，不参与调度逻辑。 */
    readonly details?: string;
}

/**
 * 单个完整性修复操作。
 *
 * `detect` 只读不写，用于判断是否需要修复；`repair` 执行实际修复，应当尽量幂等
 * （重复执行不产生副作用）。两者都是 `async`，因为底下要读 DB / 文件系统。
 * 已知失败沿 `Result.err` 上行（p26 R4：接口原「只认报告/异常」契约退役，
 * runAll 捕异常降级为平台兜网）；repo 失败不再解包转 throw。
 */
export interface IntegrityRepairOperation {
    /** 操作名，仅用于报告可读性，需在单个 registry 内唯一。 */
    readonly name: string;
    /** 兜底种类，用于按种类过滤调度。 */
    readonly kind: IntegrityRepairKind;
    /** 只读检测：当前是否处于不一致状态、需要修复。 */
    detect(): Promise<Result<IntegrityRepairDetection, AppError>>;
    /** 执行修复；应当幂等。 */
    repair(): Promise<Result<void, AppError>>;
}
