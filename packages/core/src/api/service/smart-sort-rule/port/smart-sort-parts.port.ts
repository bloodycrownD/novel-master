/**
 * Smart sort rule parts service port（编辑器预览四零件的对外协议边界，
 * layer-exports-plan §4-85）：编译 / 匹配 / 高亮切分 / 字面量解析逐字转调
 * `domain/component/smart-sort-rule` 本体，编译产物与匹配偏移逐位不变。
 *
 * `MatchSmartSortPatternResult` 随 matchPattern 端口同居转出（修订 B1⑥）。
 *
 * @module api/service/smart-sort-rule/port/smart-sort-parts.port
 */

import type { CompiledSmartSortRule } from "@/internal/domain/component/workplace/smart-sort.js";
import type { SmartSortRuleLogicError } from "@/internal/domain/component/smart-sort-rule/compile-smart-sort-rule.js";
import type { MatchSmartSortPatternResult } from "@/internal/domain/component/smart-sort-rule/match-smart-sort-pattern.js";
import type { ParsedPatternInput } from "@/internal/domain/component/smart-sort-rule/parse-pattern-input.js";
import type { SmartSortHighlightMatchInput, SmartSortHighlightSegment } from "@/internal/domain/component/smart-sort-rule/split-smart-sort-highlight-segments.js";
import type { SmartSortCaptureKind, SmartSortRule } from "@/internal/domain/model/smart-sort-rule/smart-sort-rule.js";
import type { AppError } from "@/internal/errors/app-error.js";
import type { Result } from "@/internal/errors/either.js";

/** 匹配测试结果（类型随 matchPattern 端口同居转出）。 */
export type { MatchSmartSortPatternResult, SmartSortPatternMatch } from "@/internal/domain/component/smart-sort-rule/match-smart-sort-pattern.js";

/** `/pattern/flags` 字面量解析结果（parsePatternInput 的返回类型）。 */
export type { ParsedPatternInput } from "@/internal/domain/component/smart-sort-rule/parse-pattern-input.js";

/**
 * Smart sort rule 编辑器零件服务（无状态纯规则，单例经服务出口转出）。
 *
 * @remarks 已知失败（草稿不合法、正则不可编译、非法匹配）一律沿原零件的
 * `Result` 通道回传，错误码与文案不变；方法体是原调用表达式逐字转调。
 */
export interface SmartSortPartsService {
    /** 编译启用规则（workplace 排序输入）；失败走 `Result.err`。 */
    compile(rule: SmartSortRule): Result<CompiledSmartSortRule, SmartSortRuleLogicError>;

    /** 草稿校验（name/flags/正则可编译/smart 档捕获组）。 */
    validateDraft(fields: { readonly name: string; readonly pattern: string; readonly flags: string; readonly captureKind?: SmartSortCaptureKind }, options?: { ruleId?: string }): Result<void, AppError>;

    /** 正则匹配测试（非法正则返回 `{ok:false}`，不抛）。 */
    matchPattern(pattern: string, flags: string, text: string, captureKind?: SmartSortCaptureKind): MatchSmartSortPatternResult;

    /** 按匹配偏移把测试文本切成 plain/matched 段（UTF-16 偏移口径不变）。 */
    highlightSegments(text: string, matches: readonly SmartSortHighlightMatchInput[]): SmartSortHighlightSegment[];

    /** 解析 `/pattern/flags` 字面量输入（非法降级为裸 pattern，不抛）。 */
    parsePatternInput(input: string): ParsedPatternInput;

    /** 反向拼回 `/pattern/flags` 字面量（编辑回显）。 */
    formatPatternInput(pattern: string, flags: string): string;
}
