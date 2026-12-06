/**
 * Public exports for smart sort rule management (`@novel-master/core/smart-sort-rule`).
 *
 * @module public/smart-sort-rule
 */

export {
    SmartSortRule,
    SMART_SORT_CAPTURE_KINDS,
} from "../domain/model/smart-sort-rule/smart-sort-rule.js";
export type {
    SmartSortCaptureKind,
} from "../domain/model/smart-sort-rule/smart-sort-rule.js";
export type {
    CreateSmartSortRuleInput,
    UpdateSmartSortRuleInput,
} from "../domain/model/smart-sort-rule/smart-sort-rule.schema.js";
export { SmartSortRuleIo } from "../domain/model/smart-sort-rule/smart-sort-rule-io.js";
export type { SmartSortRuleBundleDocument } from "../domain/model/smart-sort-rule/smart-sort-rule-io.js";
export { SmartSortRuleCompiler } from "../domain/component/smart-sort-rule/compile-smart-sort-rule.js";
export { SmartSortPattern } from "../domain/component/smart-sort-rule/match-smart-sort-pattern.js";
export type {
    MatchSmartSortPatternResult,
    SmartSortPatternMatch,
} from "../domain/component/smart-sort-rule/match-smart-sort-pattern.js";
export { SmartSortHighlight } from "../domain/component/smart-sort-rule/split-smart-sort-highlight-segments.js";
export type { SmartSortHighlightMatchInput } from "../domain/component/smart-sort-rule/split-smart-sort-highlight-segments.js";
export { PatternInput } from "../domain/component/smart-sort-rule/parse-pattern-input.js";
export type { ParsedPatternInput } from "../domain/component/smart-sort-rule/parse-pattern-input.js";
// 归属例外（check-public-ownership）：SmartSortRuleCompiler.compile 的返回类型，不可拆。
export type { CompiledSmartSortRule } from "../domain/component/workplace/smart-sort.js";
export { SmartSortRuleServiceFactory } from "../bootstrap/smart-sort-rule/create-smart-sort-rule.service.js";
export type { SmartSortRuleService } from "../service/smart-sort-rule/port/smart-sort-rule.port.js";
export type {
    SmartSortRuleMoveTarget,
    SmartSortRulePreviewDraft,
    SmartSortRulePreviewLine,
    SmartSortRulePreviewResult,
} from "../service/smart-sort-rule/port/smart-sort-rule.port.js";
