/**
 * Smart sort rule parts service port（编辑器预览零件的对外协议边界，
 * layer-exports-plan §4-85）：编译 / 草稿校验逐字转调
 * `domain/component/smart-sort-rule` 本体，编译产物逐位不变。匹配 / 高亮 /
 * 字面量解析四纯零件成员已改 `@novel-master/core/common` 直接导出
 * （SmartSortPattern / SmartSortHighlight / PatternInput），不再占端口成员。
 *
 * @module api/service/smart-sort-rule/port/smart-sort-parts.port
 */

import type { CompiledSmartSortRule } from "@/internal/domain/component/workplace/smart-sort.js";
import type { SmartSortRuleLogicError } from "@/internal/domain/component/smart-sort-rule/compile-smart-sort-rule.js";
import type { SmartSortCaptureKind, SmartSortRule } from "@/api/model/smart-sort-rule/smart-sort-rule.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";

/** 匹配测试结果（类型随零件同居转出，经本端口转出兼容既有消费）。 */
export type { MatchSmartSortPatternResult, SmartSortPatternMatch } from "@/api/common/smart-sort-rule/match-smart-sort-pattern.js";

/** `/pattern/flags` 字面量解析结果（类型随零件同居转出）。 */
export type { ParsedPatternInput } from "@/api/common/smart-sort-rule/parse-pattern-input.js";

/**
 * Smart sort rule 编辑器零件服务（无状态纯规则，单例经服务出口转出）。
 *
 * @remarks 已知失败（草稿不合法、正则不可编译）沿原零件的
 * `Result` 通道回传，错误码与文案不变；方法体是原调用表达式逐字转调。
 */
export interface SmartSortPartsService {
    /** 编译启用规则（workplace 排序输入）；失败走 `Result.err`。 */
    compile(rule: SmartSortRule): Result<CompiledSmartSortRule, SmartSortRuleLogicError>;

    /** 草稿校验（name/flags/正则可编译/smart 档捕获组）。 */
    validateDraft(fields: { readonly name: string; readonly pattern: string; readonly flags: string; readonly captureKind?: SmartSortCaptureKind }, options?: { ruleId?: string }): Result<void, AppError>;
}
