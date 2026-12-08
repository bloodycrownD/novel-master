/**
 * SmartSortRuleService 数据类型（变更点 4 契约搬家：接口在 service/smart-sort-rule/port/smart-sort-rule.port，数据类型归 model）。
 *
 * @module domain/model/smart-sort-rule/smart-sort-rule-service-types
 */

import type { SmartSortCaptureKind } from "@/api/model/smart-sort-rule/smart-sort-rule.js";

/** moveRule 目标：top/bottom/up/down 或绝对位次 { index }。 */
export type SmartSortRuleMoveTarget = "top" | "bottom" | "up" | "down" | { readonly index: number };

/** 预览输入草稿（编辑器半成品规则；SmartSortRule 结构兼容）。 */
export interface SmartSortRulePreviewDraft {
    readonly ruleId: string;
    readonly name: string;
    readonly pattern: string;
    readonly flags: string;
    /** 捕获档位（D13）：缺省 smart。 */
    readonly captureKind?: SmartSortCaptureKind;
}

/** 预览单行：输入顺序逐行给出命中规则与序号元组。 */
export interface SmartSortRulePreviewLine {
    readonly name: string;
    readonly matchedRuleId: string | null;
    readonly nums: readonly number[] | null;
}

/** previewSort 输出：逐行明细 + 排序后顺序。 */
export interface SmartSortRulePreviewResult {
    readonly lines: readonly SmartSortRulePreviewLine[];
    readonly sortedNames: readonly string[];
}
