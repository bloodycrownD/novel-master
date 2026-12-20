/**
 * smart_sort_rule 表的读写。
 *
 * @module domain/repository/smart-sort-rule/port/smart-sort-rule.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { SmartSortRule, SmartSortRuleDeleteParams, SmartSortRuleQueryParams, SmartSortRuleUpdateParams } from "@/api/model/smart-sort-rule/smart-sort-rule.js";

export interface SmartSortRulePort {
    /** 按条件列行，固定按 sortOrder 升序；条件都可省略。 */
    queryByParams(params: SmartSortRuleQueryParams): Promise<Result<SmartSortRule[], AppError>>;

    /** 插入一条，返回数据库发的新编号。 */
    insert(rule: SmartSortRule): Promise<Result<number, AppError>>;

    insertBatch(rules: readonly SmartSortRule[]): Promise<Result<void, AppError>>;

    /** 只改传了值的列，返回改动行数。 */
    updateByParams(params: SmartSortRuleUpdateParams): Promise<Result<number, AppError>>;

    /** 一条语句按行写不同序号。 */
    updateSortOrders(pairs: readonly { readonly id: number; readonly sortOrder: number }[]): Promise<Result<void, AppError>>;

    /** 按 ids 删除，返回删除行数；空列表不发语句。 */
    deleteByParams(params: SmartSortRuleDeleteParams): Promise<Result<number, AppError>>;

    /** 删除整表，返回删除行数。 */
    deleteAll(): Promise<Result<number, AppError>>;

    /** 当前最大序号；空表返回 0。 */
}
