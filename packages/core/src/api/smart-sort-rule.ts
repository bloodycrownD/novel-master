/**
 * Public exports for smart sort rule management (`@novel-master/core/smart-sort-rule`).
 *
 * @module public/smart-sort-rule
 */

export {
    SmartSortRule,
} from "../internal/domain/model/smart-sort-rule/smart-sort-rule.js";
export type {
    SmartSortCaptureKind,
} from "../internal/domain/model/smart-sort-rule/smart-sort-rule.js";
export { SmartSortRuleCompiler } from "../internal/domain/component/smart-sort-rule/compile-smart-sort-rule.js";
export { SmartSortPattern } from "../internal/domain/component/smart-sort-rule/match-smart-sort-pattern.js";
export type {
    MatchSmartSortPatternResult,
} from "../internal/domain/component/smart-sort-rule/match-smart-sort-pattern.js";
export { SmartSortHighlight } from "../internal/domain/component/smart-sort-rule/split-smart-sort-highlight-segments.js";
export { PatternInput } from "../internal/domain/component/smart-sort-rule/parse-pattern-input.js";
// 归属例外（check-public-ownership）：SmartSortRuleCompiler.compile 的返回类型，不可拆。
export type { CompiledSmartSortRule } from "../internal/domain/component/workplace/smart-sort.js";
export { SmartSortRuleServiceFactory } from "../internal/bootstrap/smart-sort-rule/create-smart-sort-rule.service.js";
export type {
    SmartSortRuleService,
    SmartSortRuleMoveTarget,
} from "./service/smart-sort-rule/port/smart-sort-rule.port.js";
export type {
    CreateSmartSortRuleInput,
    UpdateSmartSortRuleInput,
} from "../internal/domain/model/smart-sort-rule/smart-sort-rule.schema.js";
