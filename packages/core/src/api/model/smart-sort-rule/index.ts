/**
 * 智能排序规则域数据契约出口（`@novel-master/core/model/smart-sort-rule`）：
 * 规则 schema、捕获形态与编译产物类型（layer-exports-plan §3.2 smart-sort-rule
 * 行 mdl 段）。规则服务与编译 / 匹配零件走
 * `@novel-master/core/service/smart-sort-rule`。
 *
 * @module api/model/smart-sort-rule
 */

export { SmartSortRule } from "@/internal/domain/model/smart-sort-rule/smart-sort-rule.js";
export type { SmartSortCaptureKind } from "@/internal/domain/model/smart-sort-rule/smart-sort-rule.js";
// 归属例外（check-public-ownership）：SmartSortRuleCompiler.compile 的返回类型，不可拆。
export type { CompiledSmartSortRule } from "@/internal/domain/component/workplace/smart-sort.js";
export type { CreateSmartSortRuleInput, UpdateSmartSortRuleInput } from "@/internal/domain/model/smart-sort-rule/smart-sort-rule.schema.js";
