/**
 * restore 路径结果与参数契约（rollback-flow 与 restore-path 共用）。
 *
 * @module domain/manager/message-checkpoint/restore-path-model
 */

import type { AppError } from "@/api/common/errors/app-error.js";

// nm-style: keep-tmp-rule — 文件名带 model 是旧归类后缀，导出为 restore 路径的契约类型。
/** restore 路径的领域失败：revision 缺失、父目录建不起来等。 */
export type RestorePathError = AppError;

/** restore 单路径结果（供 reconcile 统计短路次数）。 */
export type RestorePathOutcome = "skipped_same_version" | "skipped_same_content_hash" | "restored" | "deleted";

/** restore 单路径的定位参数（恢复一律按路径寻址版本，回滚强制回退）。 */
export type RestorePathParams = {
    readonly logicalPath: string;
    readonly version: number;
};
