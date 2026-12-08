/**
 * Default smart sort rule parts service（layer-exports-plan §4-85 H1）：编辑器
 * 预览四零件的服务单例，方法体一行转调 `domain/component/smart-sort-rule`
 * 零件本体——参数原样、返回原对象、异常通道不变。
 *
 * @module api/service/smart-sort-rule/impl/smart-sort-parts.service
 */

import { SmartSortRuleCompiler } from "@/internal/domain/component/smart-sort-rule/compile-smart-sort-rule.js";
import { SmartSortPattern } from "@/internal/domain/component/smart-sort-rule/match-smart-sort-pattern.js";
import { PatternInput } from "@/internal/domain/component/smart-sort-rule/parse-pattern-input.js";
import { SmartSortHighlight } from "@/internal/domain/component/smart-sort-rule/split-smart-sort-highlight-segments.js";
import type { SmartSortPartsService } from "../port/smart-sort-parts.port.js";

/** 无状态纯规则单例（renderer / 编辑界面直连，无 conn 依赖）。 */
export const SmartSortParts: SmartSortPartsService = {
    compile(rule) {
        return SmartSortRuleCompiler.compile(rule);
    },
    validateDraft(fields, options) {
        return SmartSortRuleCompiler.validateDraft(fields, options);
    },
    matchPattern(pattern, flags, text, captureKind) {
        return SmartSortPattern.match(pattern, flags, text, captureKind);
    },
    highlightSegments(text, matches) {
        return SmartSortHighlight.splitSegments(text, matches);
    },
    parsePatternInput(input) {
        return PatternInput.parse(input);
    },
    formatPatternInput(pattern, flags) {
        return PatternInput.format(pattern, flags);
    },
};
