/**
 * Workplace repository port (core-internal).
 *
 * 规则键随统一路径改形（变更点 35）：`workplace_dir_rule` 以 `dir_path`（目录绝对
 * 路径）、`workplace_file_rule` 以 `path`（文件绝对路径）为主键，与 vfs_entry 同一
 * 坐标系；原 `scope_key + logical_path` 双键退役。全部入参为**规范化绝对路径**
 * （调用方负责 `Path.normalize`，仓储不再二次规范化）。
 *
 * @module domain/repo/workplace/workplace.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { InclusionMode, WorkplaceDirRule, WorkplaceFileRule } from "@/api/model/workplace/workplace-types.js";

/**
 * Persistence for workplace_dir_rule and workplace_file_rule.
 */
export interface WorkplaceRepository {
    upsertDirRule(rule: WorkplaceDirRule): Promise<Result<void, AppError>>;

    upsertFileRule(rule: WorkplaceFileRule): Promise<Result<void, AppError>>;

    /**
   * 批量 upsert 目录规则：走 `INSERT ... ON CONFLICT DO UPDATE`（upsert 语义），
   * 一次 `conn.batch` 提交所有行。空数组是 no-op（不发出 SQL）。
   */
    batchUpsertDirRules(rules: readonly WorkplaceDirRule[]): Promise<Result<void, AppError>>;

    /** 批量 upsert 文件规则：语义同 {@link batchUpsertDirRules}，针对 workplace_file_rule。 */
    batchUpsertFileRules(rules: readonly WorkplaceFileRule[]): Promise<Result<void, AppError>>;

    /** 列出某前缀子树（含前缀根自身）下的目录规则行，按 dir_path 升序。 */
    listDirRulesUnderPrefix(rootPath: string): Promise<WorkplaceDirRule[]>;

    /** 列出某前缀子树（含前缀根自身）下的文件规则行，按 path 升序。 */
    listFileRulesUnderPrefix(rootPath: string): Promise<WorkplaceFileRule[]>;

    findDirRule(dirPath: string): Promise<Result<WorkplaceDirRule | null, AppError>>;

    findFileRule(path: string): Promise<Result<WorkplaceFileRule | null, AppError>>;

    /**
   * 同树前缀复制（变更点 35）：先清空 `toPrefix` 子树既有规则，再把 `fromPrefix`
   * 子树（含根自身）的目录/文件规则按前缀改写复制过去——同构目录使两侧行路径
   * 形状一致（`{fromPrefix}/x → {toPrefix}/x`）。
   */
    copyRules(fromPrefix: string, toPrefix: string): Promise<Result<void, AppError>>;

    /** 删除某绝对路径前缀及其子路径下的目录/文件纳入规则（含前缀根自身）。 */
    deleteRulesUnderPrefix(prefix: string): Promise<Result<void, AppError>>;

    /**
   * 批量重命名某绝对路径前缀下的目录/文件规则路径（rename 目录时用）：
   * `oldPrefix` 自身及所有子路径原子地替换为 `newPrefix`（一条 UPDATE，含根自身等值分支）。
   */
    renameRulesUnderPrefix(oldPrefix: string, newPrefix: string): Promise<Result<void, AppError>>;
}

export type { InclusionMode, WorkplaceDirRule, WorkplaceFileRule };
