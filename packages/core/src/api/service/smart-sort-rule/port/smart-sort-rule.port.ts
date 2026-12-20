/**
 * 智能排序规则应用服务端口（对外服务接口；数据类型在 model/smart-sort-rule）。
 *
 * @module api/service/smart-sort-rule/port/smart-sort-rule.port
 */

import type { CreateSmartSortRuleInput, SmartSortCaptureKind, SmartSortRule, SmartSortRuleDeleteParams, SmartSortRuleQueryParams, SmartSortRuleUpdateParams } from "@/api/model/smart-sort-rule/smart-sort-rule.js";
import type { MatchSmartSortPatternResult, SmartSortPatternMatchParams } from "@/internal/domain/component/smart-sort-rule/smart-sort-pattern.scanner.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/** 数据类型统一自 model 转出（既有导入路径不变）。 */
export type { CreateSmartSortRuleInput, SmartSortRuleDeleteParams, SmartSortRuleQueryParams, SmartSortRuleUpdateParams, UpdateSmartSortRuleInput } from "@/api/model/smart-sort-rule/smart-sort-rule.js";
/** 匹配测试的结果与单条匹配（类型自域层零件转出）。 */
export type { MatchSmartSortPatternResult, SmartSortPatternMatch } from "@/internal/domain/component/smart-sort-rule/smart-sort-pattern.scanner.js";

/** 草稿校验入参：名称、正则、标志位、捕获类型。 */
export interface SmartSortDraftFields {
    readonly name: string;
    readonly pattern: string;
    readonly flags: string;
    readonly captureKind?: SmartSortCaptureKind;
}

/**
 * 智能排序规则服务：规则表的增删改查、启停、整表重排、恢复默认、
 * 草稿校验与正则匹配测试预览。
 *
 * @remarks 已知失败走 `Result.err(AppError)`；未知异常（含事务回滚）仍走 throw。
 */
export interface SmartSortRuleService {
    /** 按条件查询规则，固定按 sortOrder 升序；条件都可省略。 */
    queryByParams(params: SmartSortRuleQueryParams): Promise<Result<SmartSortRule[], AppError>>;

    /** 新建规则：构造实例 → 校验 → 排到末尾 → 落库（编号由数据库发）。 */
    insert(input: CreateSmartSortRuleInput): Promise<Result<SmartSortRule, AppError>>;

    /** 改规则：只改传了的列；编号不存在报 SMART_SORT_RULE_NOT_FOUND。 */
    updateByParams(params: SmartSortRuleUpdateParams): Promise<Result<void, AppError>>;

    /** 按条件删规则；内置规则不可删除，编号不存在报 SMART_SORT_RULE_NOT_FOUND。 */
    deleteByParams(params: SmartSortRuleDeleteParams): Promise<Result<void, AppError>>;

    /** 批量启停；编号不存在报 SMART_SORT_RULE_NOT_FOUND。 */
    setEnabledByParams(params: { readonly ids: readonly number[]; readonly enabled: boolean }): Promise<Result<void, AppError>>;

    /** 按给定 id 顺序整表重排（须恰好覆盖全部规则）。 */
    reorderByIds(orderedIds: readonly number[]): Promise<Result<void, AppError>>;

    /** 清空全部规则并重新种入出厂内置规则。 */
    resetDefaults(): Promise<Result<void, AppError>>;

    /** 草稿校验（name/pattern/flags/正则可编译/smart 档捕获组）。 */
    validateDraft(fields: SmartSortDraftFields, options?: { id?: number }): Result<void, AppError>;

    /** 正则匹配测试预览。 */
    matchPattern(params: SmartSortPatternMatchParams): MatchSmartSortPatternResult;
}
